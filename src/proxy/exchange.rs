//! One upstream exchange: tries routes until one answers, then relays and
//! meters the response.
use super::{
    body::{Payload, Upload},
    charge_tokens,
    headers::{content_type, is_json, response_head, upstream_headers},
    inspect::Inspector,
    rate_headers, reasoning,
    rewrite::Rewriter,
    settle, unavailable,
    upload::UploadCounter,
    upstream::{ERROR_BODY_LIMIT, error_body, read_capped, target},
};
use crate::{
    App,
    config::{Config, Model, Route, Routing},
    error::{Error, Result},
    identity::Identity,
    meter::Meter,
    router::{Outcome, Permit, free::Admission, hints::Hints},
};
use axum::{
    body::Body,
    http::{HeaderMap, HeaderValue, Method, Response, StatusCode, header},
};
use bytes::Bytes;
use futures_util::StreamExt;
use serde_json::Value;
use std::{sync::Arc, time::Duration};
use tokio::{
    sync::{mpsc, oneshot},
    time::Instant,
};

/// Chunks buffered between the upstream reader and the client.
const RELAY_BUFFER: usize = 8;

/// One proxied upstream exchange, owned by its task.
pub(super) struct Exchange {
    pub app: App,
    pub config: Arc<Config>,
    /// Index of the model in `config.models`.
    pub model: usize,
    pub path: String,
    pub query: Option<String>,
    pub method: Method,
    pub headers: HeaderMap,
    pub payload: Payload,
    pub counter: UploadCounter,
    pub meter: Meter,
    pub identity: Option<Identity>,
    pub balance: Option<i64>,
    /// Text-to-speech input characters.
    pub characters: i64,
    /// Input tokens to bill when an LLM upstream reports no usage.
    pub input_estimate: Option<i64>,
    /// The reasoning effort policy, applied again for the model of each attempt.
    pub effort: Option<reasoning::Policy>,
    /// The free-tier slot of the request. Dropping it frees the client's
    /// concurrency.
    pub free: Option<Admission>,
}

/// A response to relay, with the permit of its route and the deadline of its
/// provider.
struct Answer {
    response: reqwest::Response,
    permit: Permit,
    deadline: Instant,
}

/// The result of one attempt on a route.
enum Attempted {
    Answered(Answer),
    Failed(Failure),
}

/// An attempt that did not produce a response to stream.
enum Failure {
    /// The upstream answered with an error status.
    Http {
        status: StatusCode,
        outcome: Outcome,
        /// The body, when it was JSON and small enough to read.
        raw: Option<Bytes>,
        headers: HeaderMap,
    },
    /// No response head arrived.
    Transport { outcome: Outcome, timeout: bool },
}

impl Failure {
    fn outcome(&self) -> Outcome {
        match self {
            Self::Http { outcome, .. } | Self::Transport { outcome, .. } => *outcome,
        }
    }

    /// The failure that best explains the request to the client: the higher
    /// [`Outcome::rank`], the later one on a tie.
    fn most_useful(earlier: Option<Self>, later: Self) -> Self {
        match earlier {
            Some(earlier) if earlier.outcome().rank() > later.outcome().rank() => earlier,
            _ => later,
        }
    }
}

/// Why an exchange has no response to relay.
enum Ended {
    /// This server refused or could not send the request.
    Aborted(Error),
    /// The attempts are spent.
    Failed(Box<Failure>),
    /// No route could take the request. The wait is how long until one can.
    Unavailable(Duration),
}

impl Ended {
    fn failed(failure: Failure) -> Self {
        Self::Failed(Box::new(failure))
    }
}

/// The routes tried for one request, and how many more it may try.
struct Attempts {
    tried: Vec<usize>,
    primaries_left: usize,
    /// Fallback routes get their own attempts once the others' are spent.
    fallbacks_left: usize,
    /// A streamed body can be sent only once, whichever route took it.
    replayable: bool,
}

impl Attempts {
    fn new(routing: &Routing, model: &Model, replayable: bool) -> Self {
        Self {
            tried: Vec::new(),
            primaries_left: model.primary_attempts(routing),
            fallbacks_left: model.fallback_attempts(),
            replayable,
        }
    }

    fn record(&mut self, index: usize, fallback: bool) {
        self.tried.push(index);
        let left = if fallback {
            &mut self.fallbacks_left
        } else {
            &mut self.primaries_left
        };
        *left = left.saturating_sub(1);
    }

    fn only_fallbacks_left(&self) -> bool {
        self.primaries_left == 0
    }

    fn any_left(&self) -> bool {
        self.replayable && (self.primaries_left > 0 || self.fallbacks_left > 0)
    }
}

impl Exchange {
    /// Picks routes and sends the request (trying the next route after a
    /// retryable failure), hands the response head to the waiting handler,
    /// then relays and inspects the body until the upstream finishes, whether
    /// or not the client is still listening.
    pub(super) async fn run(mut self, head: oneshot::Sender<Result<Response<Body>>>) {
        match self.first_answer().await {
            Ok(answer) => self.relay(answer, head).await,
            Err(ended) => {
                self.meter.bytes_in = self.counter.bytes();
                let reply = self.explain(ended);
                // Settle first, so a client that has its answer can rely on
                // the books being up to date.
                settle(self.meter).await;
                let _ = head.send(reply);
            }
        }
    }

    /// Tries routes until one answers or none is left.
    async fn first_answer(&mut self) -> Result<Answer, Ended> {
        let config = Arc::clone(&self.config);
        let model = &config.models[self.model];
        let mut attempts = Attempts::new(&config.routing, model, self.payload.is_replayable());
        let mut failure: Option<Failure> = None;
        // Routes that refused this request with 400. When a later route
        // serves it, the refusals were about those routes.
        let mut refused: Vec<&Route> = Vec::new();
        loop {
            let picked = self.app.router.pick(
                &config,
                model,
                &attempts.tried,
                attempts.only_fallbacks_left(),
            );
            let picked = match picked {
                Ok(picked) => picked,
                Err(wait) => {
                    return Err(failure.map_or(Ended::Unavailable(wait), Ended::failed));
                }
            };
            let route = &model.routes[picked.index];
            attempts.record(picked.index, route.fallback);
            let failed = match self.attempt(&config, route, picked.permit).await? {
                Attempted::Answered(answer) => {
                    for other in refused {
                        self.app.router.refused_where_others_served(
                            &config.routing,
                            &other.provider,
                            &other.model,
                        );
                    }
                    return Ok(answer);
                }
                Attempted::Failed(failed) => failed,
            };
            let outcome = failed.outcome();
            if outcome == Outcome::Final {
                // No route would answer it differently.
                return Err(Ended::failed(failed));
            }
            if outcome == Outcome::Rejected {
                refused.push(route);
            }
            let kept = Failure::most_useful(failure.take(), failed);
            if !outcome.retries() || !attempts.any_left() {
                return Err(Ended::failed(kept));
            }
            failure = Some(kept);
        }
    }

    /// Sends the request to `route` and classifies what came back.
    async fn attempt(
        &mut self,
        config: &Config,
        route: &Route,
        mut permit: Permit,
    ) -> Result<Attempted, Ended> {
        let provider = config.provider(&route.provider).ok_or_else(|| {
            Ended::Aborted(Error::internal(format!(
                "unknown provider {}",
                route.provider
            )))
        })?;
        let url = target(&provider.base_url, &self.path, self.query.as_deref())
            .map_err(Ended::Aborted)?;
        let timeout = provider.timeout(config.upstream_timeout_seconds);
        let mut request = self
            .app
            .client
            .request(self.method.clone(), url)
            .headers(upstream_headers(&self.headers, provider))
            .header(header::ACCEPT_ENCODING, "identity")
            .timeout(timeout);
        // A provider without a key (a local server) gets no credential.
        if !provider.api_key.is_empty() {
            request = request.bearer_auth(&provider.api_key);
        }
        if let Some(body) = self.body_for(config, route).map_err(Ended::Aborted)? {
            request = request.body(body);
        }

        let started = Instant::now();
        let deadline = started + timeout;
        let sent = request.send().await;
        let latency = started.elapsed();
        if let Some(error) = self.counter.take_rejection() {
            // The client's upload was refused (a model part for another
            // model, a malformed form): not the route's fault.
            permit.finish(Outcome::Final, &Hints::default());
            self.meter
                .attempt(&route.provider, &route.model, 0, latency);
            return Err(Ended::Aborted(error));
        }
        let response = match sent {
            Ok(response) => response,
            Err(e) => {
                let outcome = if self.counter.client_caused() {
                    Outcome::Final
                } else {
                    Outcome::Failure
                };
                permit.finish(outcome, &Hints::default());
                self.meter
                    .attempt(&route.provider, &route.model, 0, latency);
                return Ok(Attempted::Failed(Failure::Transport {
                    outcome,
                    timeout: e.is_timeout(),
                }));
            }
        };
        let status = response.status();
        self.meter
            .attempt(&route.provider, &route.model, status.as_u16(), latency);
        if !status.is_client_error() && !status.is_server_error() {
            permit.finish(Outcome::Success, &Hints::parse(response.headers(), None));
            return Ok(Attempted::Answered(Answer {
                response,
                permit,
                deadline,
            }));
        }

        let headers = response.headers().clone();
        let raw = if is_json(content_type(&headers)) {
            read_capped(response, deadline, ERROR_BODY_LIMIT).await
        } else {
            None
        };
        let parsed: Option<Value> = raw.as_deref().and_then(|b| serde_json::from_slice(b).ok());
        let outcome = Outcome::of(Some(status.as_u16()), parsed.as_ref());
        permit.finish(outcome, &Hints::parse(&headers, parsed.as_ref()));
        tracing::info!(
            provider = %route.provider,
            model = %route.model,
            status = status.as_u16(),
            ?outcome,
            "upstream attempt failed"
        );
        Ok(Attempted::Failed(Failure::Http {
            status,
            outcome,
            raw,
            headers,
        }))
    }

    /// The request body for one attempt, naming the route's upstream model.
    fn body_for(&mut self, config: &Config, route: &Route) -> Result<Option<reqwest::Body>> {
        match &mut self.payload {
            Payload::Json { body, .. } => {
                body["model"] = route.model.as_str().into();
                if let Some(effort) = &self.effort {
                    effort.apply(config, &route.model, body)?;
                }
                let bytes = serde_json::to_vec(body).map_err(Error::internal)?;
                Ok(Some(bytes.into()))
            }
            Payload::Upload(upload) => Ok(upload.take().map(|upload| match upload {
                Upload::Raw(body) => body,
                Upload::Multipart(pending) => pending.into_body(
                    &route.model,
                    self.counter.clone(),
                    config.max_stream_body_bytes,
                ),
            })),
        }
    }

    /// Records why the exchange has no response to relay, and builds the
    /// client's answer.
    fn explain(&mut self, ended: Ended) -> Result<Response<Body>> {
        let (error, detail) = match ended {
            Ended::Aborted(error) => {
                let detail = error.to_string();
                (error, detail)
            }
            Ended::Unavailable(wait) => (unavailable(wait), "no route available".into()),
            Ended::Failed(failure) => match *failure {
                Failure::Transport { timeout, .. } => {
                    let (status, code, detail) = if self.counter.is_too_large() {
                        (
                            StatusCode::PAYLOAD_TOO_LARGE,
                            "request_too_large",
                            "upload exceeds limit",
                        )
                    } else if timeout {
                        (
                            StatusCode::GATEWAY_TIMEOUT,
                            "upstream_error",
                            "upstream timed out",
                        )
                    } else {
                        (
                            StatusCode::BAD_GATEWAY,
                            "upstream_error",
                            "upstream connection failed",
                        )
                    };
                    let error = Error::new(status, code, "Upstream request could not be completed");
                    (error, detail.into())
                }
                Failure::Http { outcome, .. } if outcome.is_capacity() => {
                    // Rate limits, unusable provider accounts and missing models
                    // are the operator's capacity, not the caller's mistake: the
                    // client gets a retry hint, never the upstream's text (which
                    // may name the operator's account, plan, or upstream model).
                    let model = &self.config.models[self.model];
                    let wait = self.app.router.soonest(&self.config, model);
                    (unavailable(wait), "upstream capacity exhausted".into())
                }
                Failure::Http {
                    outcome: Outcome::TooLarge,
                    ..
                } => (
                    Error::too_large(
                        "The request is larger than this model accepts right now. \
                     Shorten the messages or lower max_tokens and try again",
                    ),
                    "request too large for every route".into(),
                ),
                Failure::Http {
                    status,
                    outcome,
                    raw,
                    headers,
                } => return self.upstream_failure(status, outcome, raw.as_deref(), &headers),
            },
        };
        self.meter.fail(error.status, &detail);
        Err(rate_headers(error, self.free.as_ref()))
    }

    /// Answers with an upstream error about the request itself.
    ///
    /// Upstream errors are rebuilt in the API's shape: an error page that is
    /// not JSON (for example an HTML 502 from a gateway) gets a generic
    /// message, and a JSON error keeps only message, type, param and code, so
    /// upstream account details never reach the customer.
    fn upstream_failure(
        &mut self,
        status: StatusCode,
        outcome: Outcome,
        raw: Option<&[u8]>,
        upstream: &HeaderMap,
    ) -> Result<Response<Body>> {
        // A moderation refusal is about the content, even when the upstream
        // sent it as 403.
        let status = if outcome == Outcome::Refused {
            StatusCode::BAD_REQUEST
        } else {
            status
        };
        let mut headers = self.response_head(upstream)?;
        headers.remove(header::CONTENT_ENCODING);
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        let body = error_body(status, raw).to_string();
        self.meter.status = status.as_u16();
        self.meter.success = false;
        self.meter.bytes_out = body.len() as i64;
        let mut out = Response::new(Body::from(body));
        *out.status_mut() = status;
        *out.headers_mut() = headers;
        Ok(out)
    }

    /// The headers returned to the client. A failure is recorded on the meter.
    fn response_head(&mut self, upstream: &HeaderMap) -> Result<HeaderMap> {
        response_head(
            upstream,
            &self.meter,
            self.identity.as_ref(),
            self.balance,
            self.free.as_ref(),
        )
        .inspect_err(|e| self.meter.fail(e.status, "invalid response headers"))
    }

    /// Streams the response to the client while metering the upstream's
    /// bytes, then charges and settles the request.
    async fn relay(mut self, answer: Answer, head: oneshot::Sender<Result<Response<Body>>>) {
        let Answer {
            response,
            permit,
            deadline,
        } = answer;
        let status = response.status();
        self.meter.status = status.as_u16();
        self.meter.success = status.is_success();
        let (mut inspector, mut rewriter) = self.observers(response.headers());

        let (out_tx, mut out_rx) = mpsc::channel::<std::io::Result<Bytes>>(RELAY_BUFFER);
        let mut gone = match self.response_head(response.headers()) {
            Ok(headers) => {
                let stream = async_stream::stream! {
                    while let Some(item) = out_rx.recv().await {
                        yield item;
                    }
                };
                let mut out = Response::new(Body::from_stream(stream));
                *out.status_mut() = status;
                *out.headers_mut() = headers;
                head.send(Ok(out)).is_err()
            }
            Err(e) => {
                let _ = head.send(Err(e));
                true
            }
        };

        let mut source = response.bytes_stream();
        loop {
            let chunk = match tokio::time::timeout_at(deadline, source.next()).await {
                Ok(Some(Ok(bytes))) => bytes,
                Ok(None) => break,
                Ok(Some(Err(_))) | Err(_) => {
                    if !gone {
                        let message = "upstream stream interrupted";
                        self.meter.fail(StatusCode::BAD_GATEWAY, message);
                        let _ = out_tx.send(Err(std::io::Error::other(message))).await;
                    }
                    break;
                }
            };
            self.meter.bytes_in = self.counter.bytes();
            inspector.feed(&chunk);
            self.meter.usage = inspector.usage();
            // Metering saw the upstream's bytes; the client gets the
            // rewritten ones, which are what bytes_out counts.
            let chunk = rewriter.feed(chunk);
            self.meter.bytes_out = self.meter.bytes_out.saturating_add(chunk.len() as i64);
            // After the client leaves, keep draining (inspecting, not
            // buffering) so end-of-stream usage is still observed.
            if !gone && !chunk.is_empty() {
                gone = out_tx.send(Ok(chunk)).await.is_err();
            }
            if gone {
                self.meter.client_disconnected();
            }
        }
        // Whatever the rewriter held back (a buffered JSON body, a last
        // unterminated line) goes out unless the stream broke.
        if self.meter.error.is_none() {
            let rest = rewriter.finish();
            self.meter.bytes_out = self.meter.bytes_out.saturating_add(rest.len() as i64);
            if !gone && !rest.is_empty() {
                gone = out_tx.send(Ok(rest)).await.is_err();
            }
        }
        if gone {
            self.meter.client_disconnected();
        }
        self.meter.bytes_in = self.counter.bytes();
        inspector.finish();
        self.meter.usage = inspector.usage();
        charge_tokens(&self.meter, &permit, self.free.as_ref());
        // Settle before closing the body so a client that read to the end
        // can rely on the books being up to date.
        settle(self.meter).await;
        drop(out_tx);
    }

    /// The usage inspector and the white-label rewriter of a response.
    ///
    /// Successful JSON and event streams name the public model, not the
    /// upstream's, and carry no provider metadata.
    fn observers(&self, headers: &HeaderMap) -> (Inspector, Rewriter) {
        let content_type = content_type(headers);
        let inspector = Inspector::new(content_type);
        if !self.meter.success {
            return (inspector, Rewriter::Passthrough);
        }
        let mut inspector = inspector.with_characters(self.characters);
        if let Some(input) = self.input_estimate {
            inspector = inspector.with_estimate(input);
        }
        let rewriter = Rewriter::new(
            content_type,
            headers
                .get(header::CONTENT_ENCODING)
                .and_then(|v| v.to_str().ok()),
            &self.config.models[self.model].id,
            self.config.max_json_body_bytes,
        );
        (inspector, rewriter)
    }
}
