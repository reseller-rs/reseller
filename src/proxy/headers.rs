//! Header policy between clients and upstreams: which end-to-end headers are
//! forwarded in each direction, and the headers this server adds.
use crate::{
    config::Provider,
    error::{Error, Result},
    identity::Identity,
    meter::Meter,
    money,
    router::free::Admission,
};
use axum::http::{HeaderMap, HeaderName, HeaderValue, header};

const HOP_BY_HOP: [&str; 8] = [
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];
/// Client headers never forwarded upstream: credentials, routing, framing.
const STRIPPED_REQUEST: [&str; 12] = [
    "host",
    "authorization",
    "x-api-key",
    "x-admin-token",
    "cookie",
    "content-length",
    "accept-encoding",
    "forwarded",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-proto",
    "cf-connecting-ip",
];
/// Upstream headers never returned to clients.
///
/// `content-length` is dropped. A declared length makes hyper stop polling
/// the relay stream once that many bytes are written, which would drop the
/// meter before end-of-stream usage is recorded. Chunked framing is used
/// instead.
const STRIPPED_RESPONSE: [&str; 4] = [
    "set-cookie",
    "access-control-allow-origin",
    "access-control-allow-credentials",
    "content-length",
];

/// Whether an upstream response header describes the operator's upstream
/// account: its rate limits and retry hints (the router reads them, the
/// client gets its own) or its organization and project.
fn upstream_private(name: &str) -> bool {
    matches!(
        name,
        "retry-after" | "retry-after-ms" | "openai-organization" | "openai-project"
    ) || name.starts_with("x-ratelimit-")
        || name.starts_with("ratelimit")
}

/// Copies end-to-end headers in either direction.
pub(super) fn forward_headers(input: &HeaderMap, request: bool) -> HeaderMap {
    let listed_in_connection: Vec<String> = input
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(','))
        .map(|s| s.trim().to_ascii_lowercase())
        .collect();
    let mut out = HeaderMap::new();
    for (name, value) in input {
        let n = name.as_str();
        let drop = HOP_BY_HOP.contains(&n)
            || listed_in_connection.iter().any(|c| c == n)
            || if request {
                STRIPPED_REQUEST.contains(&n) || n.starts_with("sec-websocket-")
            } else {
                STRIPPED_RESPONSE.contains(&n) || upstream_private(n)
            };
        if !drop {
            out.append(name.clone(), value.clone());
        }
    }
    out
}

/// Client headers to forward plus the provider's configured extra headers.
pub(super) fn upstream_headers(client: &HeaderMap, provider: &Provider) -> HeaderMap {
    let mut headers = forward_headers(client, true);
    for (name, value) in &provider.headers {
        // Validated when the settings were saved.
        if let (Ok(name), Ok(value)) = (name.parse::<HeaderName>(), HeaderValue::from_str(value)) {
            headers.insert(name, value);
        }
    }
    headers
}

/// Response headers returned to the client: the upstream's end-to-end
/// headers, the request id, the key prefix and balance, and (for free
/// requests) the rate limit state.
pub(super) fn response_head(
    upstream: &HeaderMap,
    meter: &Meter,
    identity: Option<&Identity>,
    balance: Option<i64>,
    free: Option<&Admission>,
) -> Result<HeaderMap> {
    let mut headers = forward_headers(upstream, false);
    let mut set = |name: &'static str, value: &str| -> Result<()> {
        headers.insert(
            HeaderName::from_static(name),
            HeaderValue::from_str(value).map_err(Error::internal)?,
        );
        Ok(())
    };
    set("x-request-id", &meter.id)?;
    if let Some(i) = identity {
        set("x-key-prefix", &i.prefix)?;
    }
    if let Some(balance) = balance {
        set("x-account-balance-usd", &money::display(balance))?;
    }
    if let Some(free) = free {
        for (name, value) in free.rate.headers() {
            headers.insert(name, value);
        }
    }
    Ok(headers)
}

/// The `Content-Type` of a message, or `""`.
pub(super) fn content_type(headers: &HeaderMap) -> &str {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
}

/// Whether a content type names JSON.
pub(super) fn is_json(content_type: &str) -> bool {
    let mime = content_type.split(';').next().unwrap_or("").trim();
    mime.eq_ignore_ascii_case("application/json") || mime.ends_with("+json")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upstream_account_headers_are_not_returned() {
        let mut upstream = HeaderMap::new();
        for name in [
            "retry-after",
            "retry-after-ms",
            "x-ratelimit-remaining-tokens",
            "ratelimit-policy",
            "openai-organization",
            "x-request-id",
            "content-type",
        ] {
            upstream.insert(HeaderName::from_static(name), HeaderValue::from_static("1"));
        }
        let out = forward_headers(&upstream, false);
        let names: Vec<&str> = out.keys().map(HeaderName::as_str).collect();
        assert_eq!(names, ["x-request-id", "content-type"]);
    }
}
