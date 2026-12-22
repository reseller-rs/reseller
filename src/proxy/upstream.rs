//! The upstream side of an exchange: request URLs and error bodies.
use crate::{
    error::{Error, Result},
    router::outcome,
};
use axum::http::StatusCode;
use bytes::Bytes;
use futures_util::StreamExt;
use serde_json::Value;

/// Maps `/v1/<suffix>` onto the upstream base URL, rejecting path traversal
/// (including percent-encoded forms) so the base path stays a boundary.
pub fn target(base: &str, path: &str, query: Option<&str>) -> Result<url::Url> {
    let invalid = || Error::bad("Invalid proxy path");
    let suffix = path.strip_prefix("/v1").ok_or_else(invalid)?;
    let decoded = suffix
        .to_ascii_lowercase()
        .replace("%2e", ".")
        .replace("%2f", "/")
        .replace("%5c", "/");
    if suffix.contains('\\') || decoded.split('/').any(|s| s == ".." || s == ".") {
        return Err(invalid());
    }
    let mut url = url::Url::parse(&format!("{}{suffix}", base.trim_end_matches('/')))
        .map_err(Error::internal)?;
    url.set_query(query);
    Ok(url)
}

/// Largest upstream error body read for rewriting.
pub(super) const ERROR_BODY_LIMIT: usize = 64 * 1024;

/// Reads at most `limit` bytes of a response body before `deadline`.
/// Returns `None` when the body is larger, fails, or times out.
pub(super) async fn read_capped(
    response: reqwest::Response,
    deadline: tokio::time::Instant,
    limit: usize,
) -> Option<Bytes> {
    let mut source = response.bytes_stream();
    let mut out = Vec::new();
    loop {
        match tokio::time::timeout_at(deadline, source.next()).await {
            Ok(Some(Ok(chunk))) => {
                if out.len() + chunk.len() > limit {
                    return None;
                }
                out.extend_from_slice(&chunk);
            }
            Ok(None) => return Some(Bytes::from(out)),
            Ok(Some(Err(_))) | Err(_) => return None,
        }
    }
}

/// Rebuilds an upstream error as `{"error":{"message","type","param","code"}}`.
///
/// Only errors about the request reach here: capacity, account and catalog
/// failures are answered by the proxy itself (see [`Outcome::is_capacity`]).
pub(super) fn error_body(status: StatusCode, raw: Option<&[u8]>) -> Value {
    let generic = || {
        format!(
            "The upstream provider returned an error (HTTP {})",
            status.as_u16()
        )
    };
    let parsed: Option<Value> = raw.and_then(|b| serde_json::from_slice(b).ok());
    let error = parsed.as_ref().map(outcome::error_object);
    let text = |key: &str| {
        error
            .and_then(|e| e.get(key))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(1000).collect::<String>())
    };
    let message = text("message")
        .or_else(|| error.and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_else(generic);
    let kind = text("type").unwrap_or_else(|| {
        if status.is_server_error() {
            "server_error"
        } else if status == StatusCode::TOO_MANY_REQUESTS {
            "rate_limit_error"
        } else {
            "invalid_request_error"
        }
        .to_owned()
    });
    let code = match error.and_then(|e| e.get("code")) {
        Some(Value::String(c)) if !c.is_empty() => Value::String(c.chars().take(100).collect()),
        _ => Value::String("upstream_error".into()),
    };
    let param = text("param").map_or(Value::Null, Value::String);
    serde_json::json!({
        "error": {"message": message, "type": kind, "param": param, "code": code}
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upstream_errors_keep_only_the_openai_fields() {
        let raw = br#"{"error":{"message":"x is not a valid model ID","code":400,"metadata":{"provider_name":"P"}},"user_id":"user_123"}"#;
        let body = error_body(StatusCode::BAD_REQUEST, Some(raw));
        assert_eq!(
            body,
            serde_json::json!({"error": {
                "message": "x is not a valid model ID",
                "type": "invalid_request_error",
                "param": null,
                "code": "upstream_error",
            }})
        );
        assert!(!body.to_string().contains("user_"));
    }

    #[test]
    fn upstream_openai_errors_pass_their_fields() {
        let raw = br#"{"error":{"message":"bad","type":"invalid_request_error","param":"messages","code":"invalid_value"}}"#;
        let body = error_body(StatusCode::BAD_REQUEST, Some(raw));
        assert_eq!(body["error"]["param"], "messages");
        assert_eq!(body["error"]["code"], "invalid_value");
        // Google wraps its errors in an array.
        let raw = br#"[{"error":{"code":400,"message":"Invalid value at 'temperature'","status":"INVALID_ARGUMENT"}}]"#;
        let body = error_body(StatusCode::BAD_REQUEST, Some(raw));
        assert_eq!(body["error"]["message"], "Invalid value at 'temperature'");
    }

    #[test]
    fn non_json_upstream_errors_get_a_generic_message() {
        let body = error_body(StatusCode::SERVICE_UNAVAILABLE, None);
        assert_eq!(body["error"]["type"], "server_error");
        assert!(body["error"]["message"].as_str().unwrap().contains("503"));
    }
}
