//! Streaming upstream proxy for `/v1/*`.
//!
//! The request names a public model of the catalog. JSON bodies are buffered
//! (bounded) so the model can be resolved, free-tier limits applied and the
//! request replayed on another route. Multipart uploads stream: the prefix up
//! to the `model` part is buffered, the route is chosen from it, and the rest
//! streams to that single route. Responses stream back while an [`Inspector`]
//! extracts usage for the [`Meter`] from the upstream's own bytes. Successful
//! JSON and event-stream bodies are white-labeled on the way out (see
//! `rewrite`); every other body is relayed unchanged.
mod body;
mod exchange;
mod headers;
mod inspect;
mod models;
mod multipart;
mod reasoning;
mod rewrite;
mod upload;
mod upstream;
mod websocket;

pub use inspect::Inspector;
pub use models::list as model_list;
pub use upstream::target;

use crate::{
    App,
    config::{Capability, Config, Model, Tier},
    db,
    error::{Error, Result},
    identity::{self, Caller},
    meter::{Meter, RequestMeta},
    router::{
        Permit,
        free::{self, Admission},
    },
};
use axum::{
    body::Body,
    http::{Request, Response, StatusCode, header},
};
use body::{Incoming, Payload, Prepared};
use exchange::Exchange;
use std::{sync::Arc, time::Duration};
use tokio::sync::oneshot;
use upload::UploadCounter;

/// Which kind of endpoint serves a path.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Llm,
    Tts,
    Stt,
    Image,
}

impl Kind {
    pub fn of(path: &str) -> Self {
        match path {
            "/v1/audio/speech" => Self::Tts,
            "/v1/audio/transcriptions" | "/v1/audio/translations" => Self::Stt,
            "/v1/images" => Self::Image,
            p if p.starts_with("/v1/images/") => Self::Image,
            _ => Self::Llm,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Llm => "llm",
            Self::Tts => "tts",
            Self::Stt => "stt",
            Self::Image => "image",
        }
    }

    /// The capability a model needs to serve this kind of endpoint.
    pub fn capability(self) -> Capability {
        match self {
            Self::Llm => Capability::Chat,
            Self::Tts => Capability::Speech,
            Self::Stt => Capability::Transcription,
            Self::Image => Capability::Image,
        }
    }
}

/// Proxies one `/v1/*` request.
pub async fn handle(app: App, req: Request<Body>, ip: String) -> Result<Response<Body>> {
    let config = app.config().await;
    let caller = identity::caller(&app, req.headers(), req.extensions()).await?;
    // With the free tier off, a request without a key has nothing to use.
    if matches!(caller, Caller::Anonymous) && !config.free.enabled {
        return Err(identity::missing_credential());
    }
    let path = req.uri().path().to_owned();
    if path == "/v1/models" || path.starts_with("/v1/models/") {
        return models::serve(&app, &caller, &path).await;
    }
    let kind = Kind::of(&path);
    if req
        .headers()
        .get(header::UPGRADE)
        .is_some_and(|v| v.as_bytes().eq_ignore_ascii_case(b"websocket"))
    {
        return websocket::relay(app, req, ip, caller, config).await;
    }

    let query = req.uri().query().map(str::to_owned);
    let (parts, body) = req.into_parts();
    let counter = UploadCounter::default();
    let Prepared {
        model: index,
        payload,
    } = Incoming {
        config: &config,
        caller: &caller,
        kind,
        path: &path,
        headers: &parts.headers,
        counter: &counter,
    }
    .prepare(body)
    .await?;
    let model = &config.models[index];
    // An unsupported reasoning effort is a 400 before anything is admitted.
    let effort = match &payload {
        Payload::Json { body, .. } => {
            let effort = reasoning::Policy::read(&path, body, model.tier == Tier::Free)?;
            if let Some(effort) = &effort {
                effort.check(&config, &model.routes[0].model, body)?;
            }
            effort
        }
        Payload::Upload(_) => None,
    };
    let worst_case = payload.worst_case(&path, config.billing.default_max_output_tokens);
    // Free-tier admission is in memory and comes before any database write.
    let free = free_admission(&app, &config, &caller, model, &ip).await?;
    let identity = caller.identity().cloned();
    let route_models: Vec<&str> = model.routes.iter().map(|r| r.model.as_str()).collect();
    let meter = Meter::begin(
        &app,
        identity.clone(),
        RequestMeta {
            method: parts.method.as_str(),
            path: &path,
            kind: kind.as_str(),
            model: &model.id,
            tier: model.tier,
            routes: &route_models,
            ip: &ip,
            estimate: &worst_case,
        },
    )
    .await
    .map_err(|e| rate_headers(e, free.as_ref()))?;
    let balance = match &identity {
        Some(i) => Some(db::balance(&mut *app.db.acquire().await?, &i.account_id).await?),
        None => None,
    };

    // The upstream exchange runs on a tracked task, not on the request
    // future: a client that disconnects (even before the response head)
    // cannot cancel it, so usage the upstream already charged us for is
    // always observed and settled.
    let (head_tx, head_rx) = oneshot::channel();
    let exchange = Exchange {
        app: app.clone(),
        config: Arc::clone(&config),
        model: index,
        query,
        method: parts.method,
        headers: parts.headers,
        characters: payload.characters(&path),
        input_estimate: payload.input_estimate(&path),
        path,
        payload,
        counter,
        meter,
        identity,
        balance,
        effort,
        free,
    };
    app.tasks.spawn(exchange.run(head_tx));
    head_rx
        .await
        .map_err(|_| Error::internal("upstream exchange ended without a response"))?
}

/// Free-tier admission of a request to `model`, or `None` when the request is
/// not subject to it (a paid model, or the operator).
///
/// The client is charged by address, except for a key of a paying or trusted
/// account, which has a budget of its own.
async fn free_admission(
    app: &App,
    config: &Config,
    caller: &Caller,
    model: &Model,
    ip: &str,
) -> Result<Option<Admission>> {
    if model.tier != Tier::Free || matches!(caller, Caller::Operator) {
        return Ok(None);
    }
    let subject = match caller {
        Caller::Key(identity)
            if crate::billing::is_paying(&mut *app.db.acquire().await?, &identity.account_id)
                .await? =>
        {
            format!("acct:{}", identity.account_id)
        }
        _ => free::ip_subject(ip, config.free.ipv6_prefix),
    };
    app.router.free.admit(config, &subject).map(Some)
}

/// 503 `capacity_exhausted`: no route can take the request for `wait`.
fn unavailable(wait: Duration) -> Error {
    Error::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "capacity_exhausted",
        "No upstream capacity is available for this model right now. Retry shortly",
    )
    .retry_after_ms(u64::try_from(wait.as_millis()).unwrap_or(u64::MAX))
}

/// Adds the free-tier rate limit headers to an error.
fn rate_headers(mut error: Error, free: Option<&Admission>) -> Error {
    if let Some(free) = free {
        for (name, value) in free.rate.headers() {
            error = error.with_header(name, value);
        }
    }
    error
}

/// Charges the token budgets of the route and the free tier, once the usage
/// of the request is known.
fn charge_tokens(meter: &Meter, permit: &Permit, free: Option<&Admission>) {
    let tokens = u64::try_from(meter.usage.total).unwrap_or(0);
    permit.charge_tokens(tokens);
    if let Some(free) = free {
        free.guard.charge_tokens(tokens);
    }
}

async fn settle(meter: Meter) {
    if let Err(e) = meter.finish().await {
        tracing::error!(error = %e, "request settlement failed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoints_need_the_matching_capability() {
        for (path, capability) in [
            ("/v1/chat/completions", Capability::Chat),
            ("/v1/embeddings", Capability::Chat),
            ("/v1/audio/speech", Capability::Speech),
            ("/v1/audio/transcriptions", Capability::Transcription),
            ("/v1/images/generations", Capability::Image),
        ] {
            assert_eq!(Kind::of(path).capability(), capability, "{path}");
        }
    }
}
