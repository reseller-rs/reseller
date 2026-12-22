//! Reading a request body and resolving its model.
//!
//! JSON is buffered (bounded), so it can be rewritten and replayed on another
//! route. Uploads stream to a single route.
use super::{
    Kind,
    headers::{content_type, is_json},
    inspect, models, multipart,
    upload::{Bound, PendingUpload, UploadCounter, raw_body},
};
use crate::{
    config::{Config, Model, Tier},
    error::{Error, Result},
    identity::Caller,
    meter::Usage,
};
use axum::{
    body::{Body, to_bytes},
    http::{HeaderMap, header},
};
use serde_json::Value;
use std::sync::Arc;

/// The body of a request while it waits for a route.
pub(super) enum Payload {
    /// Buffered JSON object and its serialized size. The model (and the
    /// reasoning effort) is rewritten for each attempt.
    Json { body: Value, bytes: usize },
    /// Streamed body, taken by the attempt that sends it.
    Upload(Option<Upload>),
}

/// A streamed request body.
pub(super) enum Upload {
    /// Forwarded unchanged.
    Raw(reqwest::Body),
    /// A multipart form whose `model` part is rewritten to the route's model.
    Multipart(Box<PendingUpload>),
}

impl Payload {
    /// Whether the body can be sent again on another route.
    pub(super) fn is_replayable(&self) -> bool {
        matches!(self, Self::Json { .. })
    }

    /// The most the request can use, held against the caller's balance and
    /// limits. The usage of an upload is unknown up front.
    pub(super) fn worst_case(&self, path: &str, default_max_output_tokens: u32) -> Usage {
        match self {
            Self::Json { body, bytes } => {
                inspect::worst_case(path, body, *bytes, i64::from(default_max_output_tokens))
            }
            Self::Upload(_) => Usage::NONE,
        }
    }

    /// The billable characters of a text-to-speech request.
    pub(super) fn characters(&self, path: &str) -> i64 {
        match self {
            Self::Json { body, .. } if path == "/v1/audio/speech" => body["input"]
                .as_str()
                .map_or(0, |s| i64::try_from(s.chars().count()).unwrap_or(i64::MAX)),
            _ => 0,
        }
    }

    /// The input tokens to bill when an LLM upstream reports no usage.
    pub(super) fn input_estimate(&self, path: &str) -> Option<i64> {
        match self {
            Self::Json { body, bytes }
                if matches!(
                    path,
                    "/v1/chat/completions" | "/v1/responses" | "/v1/completions"
                ) =>
            {
                Some(inspect::estimate_input_tokens(body, *bytes))
            }
            _ => None,
        }
    }
}

/// A request body ready to send.
pub(super) struct Prepared {
    /// Index of the resolved model in `config.models`.
    pub model: usize,
    pub payload: Payload,
}

/// A request whose body has not been read yet.
pub(super) struct Incoming<'a> {
    pub config: &'a Arc<Config>,
    pub caller: &'a Caller,
    pub kind: Kind,
    pub path: &'a str,
    pub headers: &'a HeaderMap,
    pub counter: &'a UploadCounter,
}

impl Incoming<'_> {
    /// Reads the request body and resolves its model.
    ///
    /// Everything except multipart uploads and speech-to-text is read as JSON,
    /// whatever the Content-Type says, so a mislabelled body cannot skip model
    /// resolution, allowlists, or billing. Only an empty body passes through.
    pub(super) async fn prepare(&self, body: Body) -> Result<Prepared> {
        let content_type = content_type(self.headers);
        let boundary = multipart::boundary(content_type);
        let json = is_json(content_type);
        if json || (self.kind != Kind::Stt && boundary.is_none()) {
            self.buffered(body, json).await
        } else {
            self.streamed(body, boundary).await
        }
    }

    fn resolve(&self, requested: Option<&str>) -> Result<&Model> {
        models::resolve(self.config, self.caller, self.kind.capability(), requested)
    }

    async fn buffered(&self, body: Body, declared_json: bool) -> Result<Prepared> {
        let config = self.config;
        // Anonymous callers can only use free models: bound the read by the
        // free body limit.
        let read_limit = match self.caller {
            Caller::Anonymous if config.free.max_body_bytes > 0 => {
                config.max_json_body_bytes.min(config.free.max_body_bytes)
            }
            _ => config.max_json_body_bytes,
        };
        let bytes = to_bytes(body, read_limit)
            .await
            .map_err(|_| Error::too_large("JSON body exceeds limit"))?;
        self.counter.add(bytes.len(), read_limit);
        if bytes.is_empty() && !declared_json {
            return Ok(Prepared {
                model: index_of(config, self.resolve(None)?),
                payload: Payload::Upload(Some(Upload::Raw(bytes.into()))),
            });
        }
        let mut value: Value = serde_json::from_slice(&bytes)?;
        if !value.is_object() {
            return Err(Error::bad("JSON body must be an object"));
        }
        let model = match value.get("model") {
            None | Some(Value::Null) => self.resolve(None)?,
            Some(Value::String(name)) => self.resolve(Some(name))?,
            Some(_) => return Err(Error::bad("model must be a string")),
        };
        self.normalize(&mut value, model, bytes.len())?;
        Ok(Prepared {
            model: index_of(config, model),
            payload: Payload::Json {
                bytes: serde_json::to_vec(&value)?.len(),
                body: value,
            },
        })
    }

    /// Applies the free-tier limits and the model's defaults to a JSON body,
    /// and asks for the usage that billing needs.
    fn normalize(&self, body: &mut Value, model: &Model, received: usize) -> Result<()> {
        body["model"] = model.id.clone().into();
        // The free-tier rules do not apply to the operator.
        if model.tier == Tier::Free && !matches!(self.caller, Caller::Operator) {
            let limits = &self.config.free;
            if limits.max_body_bytes > 0 && received > limits.max_body_bytes {
                return Err(Error::too_large(format!(
                    "Free requests accept bodies of at most {} bytes",
                    limits.max_body_bytes
                )));
            }
            if limits.max_output_tokens > 0 {
                clamp_output_tokens(body, self.path, limits.max_output_tokens);
            }
        }
        if self.kind == Kind::Tts
            && !model.voice.is_empty()
            && body.get("voice").is_none_or(Value::is_null)
        {
            body["voice"] = model.voice.clone().into();
        }
        if self.path == "/v1/chat/completions" && body["stream"] == true {
            // Ask for the final usage chunk so streamed responses can be billed.
            if body.get("stream_options").is_none_or(Value::is_null) {
                body["stream_options"] = serde_json::json!({});
            }
            if !body["stream_options"].is_object() {
                return Err(Error::bad("stream_options must be an object"));
            }
            body["stream_options"]["include_usage"] = true.into();
        }
        Ok(())
    }

    async fn streamed(&self, body: Body, boundary: Option<String>) -> Result<Prepared> {
        let config = self.config;
        let max = config.max_stream_body_bytes;
        if self
            .headers
            .get(header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<usize>().ok())
            .is_some_and(|n| n > max)
        {
            return Err(Error::too_large("Upload exceeds limit"));
        }
        let (model, upload) = match boundary {
            // Not a form: the model cannot be read or rewritten.
            None => (
                self.resolve(None)?,
                Upload::Raw(raw_body(body, self.counter.clone(), max)),
            ),
            Some(boundary) => {
                let mut pending =
                    PendingUpload::read(config, &boundary, body, self.counter).await?;
                let model = self.resolve(pending.requested())?;
                pending.bind(Bound {
                    config: Arc::clone(config),
                    caller: self.caller.clone(),
                    capability: self.kind.capability(),
                    id: model.id.clone(),
                })?;
                (model, Upload::Multipart(Box::new(pending)))
            }
        };
        Ok(Prepared {
            model: index_of(config, model),
            payload: Payload::Upload(Some(upload)),
        })
    }
}

fn index_of(config: &Config, model: &Model) -> usize {
    config
        .models
        .iter()
        .position(|m| std::ptr::eq(m, model))
        .expect("the model comes from the catalog")
}

/// Caps every output token limit of a free request at `max`, and sets one
/// when the request has none. Chat, completions and responses requests only.
fn clamp_output_tokens(body: &mut Value, path: &str, max: u32) {
    let field = match path {
        "/v1/chat/completions" | "/v1/completions" => "max_tokens",
        "/v1/responses" => "max_output_tokens",
        _ => return,
    };
    let max = i64::from(max);
    let mut present = false;
    for key in ["max_tokens", "max_completion_tokens", "max_output_tokens"] {
        if let Some(n) = body.get(key).filter(|v| !v.is_null()) {
            present = true;
            if n.as_i64().is_none_or(|n| n > max) {
                body[key] = max.into();
            }
        }
    }
    if !present {
        body[field] = max.into();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_tokens_are_clamped_or_injected_for_free_requests() {
        use serde_json::json;
        let chat = "/v1/chat/completions";
        let mut body = json!({"max_tokens": 100000, "max_completion_tokens": 50});
        clamp_output_tokens(&mut body, chat, 4096);
        assert_eq!(
            body,
            json!({"max_tokens": 4096, "max_completion_tokens": 50})
        );
        let mut body = json!({"messages": []});
        clamp_output_tokens(&mut body, chat, 4096);
        assert_eq!(body["max_tokens"], 4096);
        let mut body = json!({"input": "x", "max_output_tokens": 9000});
        clamp_output_tokens(&mut body, "/v1/responses", 4096);
        assert_eq!(body["max_output_tokens"], 4096);
        let mut body = json!({"input": "x"});
        clamp_output_tokens(&mut body, "/v1/responses", 4096);
        assert_eq!(body["max_output_tokens"], 4096);
        // A nonsense value is replaced, and other routes are untouched.
        let mut body = json!({"max_tokens": "lots"});
        clamp_output_tokens(&mut body, "/v1/completions", 10);
        assert_eq!(body["max_tokens"], 10);
        let mut body = json!({"input": "x"});
        clamp_output_tokens(&mut body, "/v1/embeddings", 10);
        assert_eq!(body, json!({"input": "x"}));
    }
}
