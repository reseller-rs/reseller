//! Dispatch of the API paths: which handler serves a path, which rate limits
//! guard it, and the client address they are charged to.
use crate::{
    App, api,
    config::ClientIp,
    error::{Error, Result},
    identity, mcp, oauth,
    payments::Webhook,
    proxy, security, stats,
};
use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{ConnectInfo, State},
    http::{HeaderMap, Method, Request},
    response::{
        IntoResponse, Response,
        sse::{Event, KeepAlive, Sse},
    },
};
use serde_json::json;
use std::{
    convert::Infallible,
    net::{IpAddr, SocketAddr},
    time::Duration,
};

const WEBHOOK_BODY_LIMIT: usize = 1024 * 1024;
const EVENTS_INTERVAL: Duration = Duration::from_secs(5);

/// The handler that serves a path outside the page routes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Endpoint {
    /// Payment provider notifications.
    Webhook(Webhook),
    /// Issues signup challenges, on a rate limit of their own.
    SignupChallenge,
    /// The customer API.
    Customer,
    /// The administrator API.
    Admin,
    /// The administrator's live overview.
    AdminEvents,
    Mcp,
    /// The API behind the OAuth consent page.
    Consent,
    /// Discovery, the model list, and the upstream routes.
    V1,
    Unknown,
}

impl Endpoint {
    fn of(path: &str) -> Self {
        let mut segments = path.strip_prefix('/').unwrap_or(path).split('/');
        let head = [
            segments.next().unwrap_or_default(),
            segments.next().unwrap_or_default(),
        ];
        match (path, head) {
            ("/v1/signup/challenge", _) => Self::SignupChallenge,
            ("/admin/api/events", _) => Self::AdminEvents,
            ("/oauth/api/authorize", _) => Self::Consent,
            (_, ["v1", "keys" | "account" | "plans" | "signup"]) => Self::Customer,
            (_, ["v1", _]) => Self::V1,
            (_, ["admin", "api"]) => Self::Admin,
            ("/mcp", _) => Self::Mcp,
            _ => Webhook::of(path).map_or(Self::Unknown, Self::Webhook),
        }
    }

    /// Whether requests count against the per-IP management rate limit.
    fn is_management(self) -> bool {
        matches!(
            self,
            Self::Customer | Self::Admin | Self::AdminEvents | Self::Mcp | Self::Consent
        )
    }

    /// Whether the endpoint reads credentials, so failed guesses count
    /// against the per-IP budget.
    fn takes_credentials(self) -> bool {
        self.is_management() || matches!(self, Self::V1 | Self::SignupChallenge)
    }
}

fn discovery() -> serde_json::Value {
    json!({
        "service": "reseller",
        "api_base": "/v1",
        "models": "/v1/models",
        "keys": "/v1/keys",
        "plans": "/v1/plans",
        "signup": "/v1/signup",
        "mcp": "/mcp",
        "routes": {
            "chat": ["/v1/chat/completions", "/v1/responses", "/v1/completions", "/v1/embeddings", "/v1/moderations", "/v1/realtime"],
            "speech": ["/v1/audio/speech"],
            "transcription": ["/v1/audio/transcriptions", "/v1/audio/translations"],
            "image": ["/v1/images", "/v1/images/generations", "/v1/images/edits", "/v1/images/variations"],
        },
        "docs": "/docs/",
        "workspace": "/workspace/",
        "admin": "/admin/",
    })
}

/// How a `/v1` path outside the customer routes is served.
#[derive(Debug, PartialEq, Eq)]
enum V1 {
    /// `GET /v1`.
    Discovery,
    /// The model list, or an upstream route.
    Proxy,
    /// A known path called with another method. Holds the `Allow` value.
    Method(&'static str),
    Unknown,
}

/// The methods a `/v1` path accepts, or `None` for an unknown path.
fn v1_methods(path: &str) -> Option<&'static str> {
    match path {
        "/v1" | "/v1/models" | "/v1/realtime" => Some("GET"),
        "/v1/chat/completions"
        | "/v1/completions"
        | "/v1/embeddings"
        | "/v1/moderations"
        | "/v1/audio/speech"
        | "/v1/audio/transcriptions"
        | "/v1/audio/translations"
        | "/v1/images"
        | "/v1/images/generations"
        | "/v1/images/edits"
        | "/v1/images/variations"
        | "/v1/responses" => Some("POST"),
        _ => {
            let rest = path.strip_prefix("/v1/")?;
            if let Some(id) = rest.strip_prefix("models/") {
                return (!id.is_empty()).then_some("GET");
            }
            if let Some(sub) = rest.strip_prefix("realtime/") {
                return (!sub.is_empty()).then_some("POST");
            }
            match rest.strip_prefix("responses/")?.split_once('/') {
                None if rest.len() > "responses/".len() => Some("GET, DELETE"),
                Some((id, tail)) if !id.is_empty() && !tail.is_empty() => Some("GET, POST"),
                _ => None,
            }
        }
    }
}

fn v1_route(method: &Method, path: &str) -> V1 {
    match v1_methods(path) {
        None => V1::Unknown,
        Some(allow) if allow.split(", ").any(|m| m == method.as_str()) => {
            if path == "/v1" {
                V1::Discovery
            } else {
                V1::Proxy
            }
        }
        Some(allow) => V1::Method(allow),
    }
}

fn unknown_url(method: &Method, path: &str) -> Error {
    Error::not_found("unknown_url", format!("Invalid URL ({method} {path})"))
}

/// The client address from the one configured source, falling back to the
/// TCP peer when that header is missing or malformed. Other forwarding
/// headers are never read, so clients cannot choose their address.
pub(super) fn client_ip(peer: SocketAddr, headers: &HeaderMap, source: ClientIp) -> IpAddr {
    let parse = |v: &str| v.trim().parse::<IpAddr>().ok();
    match source {
        ClientIp::Peer => None,
        ClientIp::XForwardedFor => headers
            .get_all("x-forwarded-for")
            .iter()
            .filter_map(|v| v.to_str().ok())
            .flat_map(|v| v.split(','))
            .last()
            .and_then(parse),
        ClientIp::CfConnectingIp => headers
            .get("cf-connecting-ip")
            .and_then(|v| v.to_str().ok())
            .and_then(parse),
    }
    .unwrap_or_else(|| peer.ip())
}

/// Serves every path without a route of its own.
pub(super) async fn dispatch(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    req: Request<Body>,
) -> Response {
    guard(app, peer, req)
        .await
        .unwrap_or_else(IntoResponse::into_response)
}

/// Applies the per-IP rate limits around [`serve`].
async fn guard(app: App, peer: SocketAddr, req: Request<Body>) -> Result<Response> {
    let endpoint = Endpoint::of(req.uri().path());
    let ip = client_ip(peer, req.headers(), app.config().await.client_ip).to_string();
    if endpoint.is_management() {
        security::management(&app, &ip).await?;
    }
    // Credentialed requests: refuse before any database lookup once this IP
    // has exhausted its invalid-credential budget.
    let credentialed = endpoint.takes_credentials()
        && (identity::token(req.headers()).is_some()
            || req.headers().contains_key("x-admin-token"));
    if credentialed {
        security::check_auth_failures(&app, &ip).await?;
    }
    let result = serve(&app, endpoint, req, &ip).await;
    if credentialed
        && let Err(e) = &result
        && security::is_auth_failure(e)
    {
        security::record_auth_failure(&app, &ip).await;
    }
    result
}

async fn serve(app: &App, endpoint: Endpoint, req: Request<Body>, ip: &str) -> Result<Response> {
    let path = req.uri().path().to_owned();
    let method = req.method().clone();
    match endpoint {
        Endpoint::Webhook(webhook) if method == Method::POST => {
            let (parts, body) = req.into_parts();
            let body = to_bytes(body, WEBHOOK_BODY_LIMIT)
                .await
                .map_err(|_| Error::too_large("Webhook too large"))?;
            Ok(Json(webhook.handle(app, &parts.headers, &body).await?).into_response())
        }
        Endpoint::AdminEvents if method == Method::GET => {
            admin_events(app.clone(), req.headers().clone()).await
        }
        Endpoint::Mcp => mcp::handle(app, req, ip).await,
        Endpoint::Consent => match method {
            Method::GET => oauth::authorize_info(app, req).await,
            Method::POST => oauth::authorize_decide(app, req, ip).await,
            _ => Err(Error::method_not_allowed("GET, POST", "Use GET or POST")),
        },
        Endpoint::Admin | Endpoint::AdminEvents => {
            Ok(Json(api::admin(app, req, ip).await?).into_response())
        }
        Endpoint::Customer | Endpoint::SignupChallenge => {
            Ok(Json(api::customer(app, req, ip).await?).into_response())
        }
        Endpoint::V1 => match v1_route(&method, &path) {
            V1::Discovery => Ok(Json(discovery()).into_response()),
            V1::Proxy => proxy::handle(app.clone(), req, ip.to_owned()).await,
            V1::Method(allow) => Err(Error::method_not_allowed(
                allow,
                format!("Method {method} is not allowed for {path}. Use {allow}."),
            )),
            V1::Unknown => Err(unknown_url(&method, &path)),
        },
        Endpoint::Webhook(_) | Endpoint::Unknown => Err(unknown_url(&method, &path)),
    }
}

/// Server-sent overview snapshots for the console. The token is re-checked
/// on every tick so a rotated administrator token ends open streams.
async fn admin_events(app: App, headers: HeaderMap) -> Result<Response> {
    identity::admin(&app, &headers).await?;
    let stream = async_stream::stream! {
        let mut interval = tokio::time::interval(EVENTS_INTERVAL);
        loop {
            interval.tick().await;
            if identity::admin(&app, &headers).await.is_err() {
                break;
            }
            match stats::overview(&app).await {
                Ok(snapshot) => {
                    yield Ok::<_, Infallible>(Event::default().event("snapshot").data(snapshot.to_string()));
                }
                Err(_) => break,
            }
        }
    };
    Ok(Sse::new(stream)
        .keep_alive(KeepAlive::default())
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        let mut h = HeaderMap::new();
        for (k, v) in pairs {
            h.append(*k, v.parse().unwrap());
        }
        h
    }

    #[test]
    fn v1_paths_are_routed_by_method() {
        let route = |m: &Method, p: &str| v1_route(m, p);
        let (get, post, delete) = (Method::GET, Method::POST, Method::DELETE);
        assert_eq!(route(&get, "/v1"), V1::Discovery);
        assert_eq!(route(&post, "/v1"), V1::Method("GET"));
        for path in [
            "/v1/chat/completions",
            "/v1/completions",
            "/v1/embeddings",
            "/v1/moderations",
            "/v1/audio/speech",
            "/v1/audio/transcriptions",
            "/v1/audio/translations",
            "/v1/images",
            "/v1/images/generations",
            "/v1/images/edits",
            "/v1/images/variations",
            "/v1/responses",
            "/v1/realtime/calls",
            "/v1/realtime/client_secrets",
        ] {
            assert_eq!(route(&post, path), V1::Proxy, "{path}");
            assert_eq!(route(&get, path), V1::Method("POST"), "{path}");
        }
        for path in [
            "/v1/models",
            "/v1/models/gpt",
            "/v1/models/meta/muse-image",
            "/v1/realtime",
        ] {
            assert_eq!(route(&get, path), V1::Proxy, "{path}");
            assert_eq!(route(&post, path), V1::Method("GET"), "{path}");
        }
        assert_eq!(route(&get, "/v1/responses/resp_1"), V1::Proxy);
        assert_eq!(route(&delete, "/v1/responses/resp_1"), V1::Proxy);
        assert_eq!(
            route(&post, "/v1/responses/resp_1"),
            V1::Method("GET, DELETE")
        );
        assert_eq!(route(&get, "/v1/responses/resp_1/input_items"), V1::Proxy);
        assert_eq!(route(&post, "/v1/responses/resp_1/cancel"), V1::Proxy);
        assert_eq!(
            route(&delete, "/v1/responses/resp_1/cancel"),
            V1::Method("GET, POST")
        );
    }

    #[test]
    fn unknown_v1_paths_are_not_proxied() {
        for path in [
            "/v1/",
            "/v1/files",
            "/v1/chat",
            "/v1/chat/completions/",
            "/v1/models/",
            "/v1/responses/",
            "/v1/responses//cancel",
            "/v1/responses/resp_1/",
            "/v1/realtime/",
            "/v1/../etc",
        ] {
            assert_eq!(route_of(path), V1::Unknown, "{path}");
        }
        let e = unknown_url(&Method::GET, "/v1/files");
        assert_eq!((e.status.as_u16(), e.code), (404, "unknown_url"));
        assert_eq!(e.message, "Invalid URL (GET /v1/files)");
    }

    fn route_of(path: &str) -> V1 {
        v1_route(&Method::POST, path)
    }

    #[test]
    fn client_ip_reads_only_the_configured_source() {
        let peer: SocketAddr = "10.0.0.1:5000".parse().unwrap();
        let ip = |s: &str| s.parse::<IpAddr>().unwrap();
        let spoofed = headers(&[
            ("x-forwarded-for", "1.1.1.1, 203.0.113.9"),
            ("cf-connecting-ip", "198.51.100.4"),
        ]);
        assert_eq!(client_ip(peer, &spoofed, ClientIp::Peer), peer.ip());
        // Behind a proxy that appends the address: the last entry, never the
        // client-sent CF-Connecting-IP or earlier entries.
        assert_eq!(
            client_ip(peer, &spoofed, ClientIp::XForwardedFor),
            ip("203.0.113.9")
        );
        assert_eq!(
            client_ip(peer, &spoofed, ClientIp::CfConnectingIp),
            ip("198.51.100.4")
        );
        let garbage = headers(&[("x-forwarded-for", "not-an-ip")]);
        assert_eq!(
            client_ip(peer, &garbage, ClientIp::XForwardedFor),
            peer.ip()
        );
        assert_eq!(
            client_ip(peer, &garbage, ClientIp::CfConnectingIp),
            peer.ip()
        );
    }

    #[test]
    fn paths_map_to_their_endpoint() {
        for (path, endpoint) in [
            ("/webhooks/stripe", Endpoint::Webhook(Webhook::Stripe)),
            ("/webhooks/other", Endpoint::Unknown),
            ("/v1/signup", Endpoint::Customer),
            ("/v1/signup/challenge", Endpoint::SignupChallenge),
            ("/v1/keys/k1/rotate", Endpoint::Customer),
            ("/v1/keyscan", Endpoint::V1),
            ("/v1", Endpoint::V1),
            ("/v1/models", Endpoint::V1),
            ("/v10/models", Endpoint::Unknown),
            ("/admin/api/overview", Endpoint::Admin),
            ("/admin/api/events", Endpoint::AdminEvents),
            ("/admin/other", Endpoint::Unknown),
            ("/mcp", Endpoint::Mcp),
            ("/mcp/x", Endpoint::Unknown),
            ("/oauth/api/authorize", Endpoint::Consent),
            ("/", Endpoint::Unknown),
        ] {
            assert_eq!(Endpoint::of(path), endpoint, "{path}");
        }
    }
}
