//! OAuth 2.1 authorization server for the remote MCP endpoint.
//!
//! Implements what MCP clients need to connect by URL alone: protected
//! resource and authorization server metadata (RFC 9728, RFC 8414), dynamic
//! public-client registration (RFC 7591), the authorization code flow with
//! PKCE S256 (RFC 7636) and resource indicators (RFC 8707), refresh token
//! rotation with reuse detection, and revocation (RFC 7009).
//!
//! The consent screen is part of the single-page UI. `GET /oauth/authorize`
//! serves the page, which calls `/oauth/api/authorize` to validate the request
//! and to record the user's decision. The user proves who they are with an API
//! key or dashboard token, and the resulting grant is bound to that key.
//!
//! Codes and tokens are stored as HMAC digests only. Access tokens work on
//! `/mcp` only. A grant stops working as soon as its key does.
mod apps;
mod authorize;
mod clients;
mod error;
mod token;

pub use apps::{list_apps, revoke_app};
pub use authorize::{authorize_decide, authorize_info};
pub use token::authenticate_access;

use crate::{
    App,
    config::Config,
    error::{Error, Result},
    security,
};
use axum::{
    Json,
    body::{Body, to_bytes},
    http::{Method, Request, header},
    response::{IntoResponse, Response},
};
use error::{OErr, OResult};
use serde_json::{Value, json};
use std::collections::HashMap;

/// The only scope: access to the MCP endpoint.
pub const SCOPE: &str = "mcp";
/// Prefix of OAuth access tokens.
pub const ACCESS_PREFIX: &str = "mcp_at_";
const MAX_BODY_BYTES: usize = 64 * 1024;

/// Whether the authorization server is served.
pub fn enabled(config: &Config) -> bool {
    config.mcp.enabled && config.mcp.oauth
}

fn issuer(config: &Config) -> &str {
    config.public_base()
}

fn resource_of(config: &Config) -> String {
    format!("{}/mcp", issuer(config))
}

/// Whether `uri` names the MCP endpoint, with or without a trailing slash.
fn is_resource(config: &Config, uri: &str) -> bool {
    uri.strip_suffix('/').unwrap_or(uri) == resource_of(config)
}

/// Whether `s` is a well-formed PKCE verifier or challenge (RFC 7636).
fn valid_pkce_string(s: &str) -> bool {
    (43..=128).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~'))
}

/// The `WWW-Authenticate` challenge of a `/mcp` 401, or `None` when OAuth is
/// off. `invalid` adds `error="invalid_token"` (a credential was presented).
pub fn challenge(config: &Config, invalid: bool) -> Option<String> {
    enabled(config).then(|| {
        format!(
            "Bearer resource_metadata=\"{}/.well-known/oauth-protected-resource/mcp\", scope=\"{SCOPE}\"{}",
            issuer(config),
            if invalid {
                ", error=\"invalid_token\""
            } else {
                ""
            }
        )
    })
}

fn ensure_enabled(config: &Config) -> Result<()> {
    if enabled(config) {
        Ok(())
    } else {
        Err(Error::not_found(
            "oauth_disabled",
            "OAuth is not enabled on this server",
        ))
    }
}

fn metadata(config: &Config, path: &str) -> Option<Value> {
    let base = issuer(config);
    let rest = path.strip_prefix("/.well-known/")?;
    let rest = rest.strip_suffix("/mcp").unwrap_or(rest);
    match rest {
        "oauth-protected-resource" => Some(json!({
            "resource": resource_of(config),
            "authorization_servers": [base],
            "scopes_supported": [SCOPE],
            "bearer_methods_supported": ["header"],
            "resource_name": config.branding.name,
        })),
        "oauth-authorization-server" | "openid-configuration" => Some(json!({
            "issuer": base,
            "authorization_endpoint": format!("{base}/oauth/authorize"),
            "token_endpoint": format!("{base}/oauth/token"),
            "registration_endpoint": format!("{base}/oauth/register"),
            "revocation_endpoint": format!("{base}/oauth/revoke"),
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": ["none"],
            "scopes_supported": [SCOPE],
            "authorization_response_iss_parameter_supported": true,
            "service_documentation": format!("{base}/docs/"),
        })),
        _ => None,
    }
}

/// Serves the endpoints that allow any origin: `/.well-known/*`,
/// `/oauth/token`, `/oauth/register` and `/oauth/revoke`.
pub async fn serve_public(app: &App, req: Request<Body>, ip: &str) -> Response {
    let result = public(app, req, ip).await;
    result.unwrap_or_else(IntoResponse::into_response)
}

async fn public(app: &App, req: Request<Body>, ip: &str) -> OResult<Response> {
    let config = app.config().await;
    ensure_enabled(&config)?;
    let path = req.uri().path().to_owned();
    let allowed = if path.starts_with("/.well-known/") {
        Method::GET
    } else {
        Method::POST
    };
    if *req.method() != allowed {
        return Err(Error::method_not_allowed(
            if allowed == Method::GET {
                "GET"
            } else {
                "POST"
            },
            format!("Use {allowed} for {path}"),
        )
        .into());
    }
    if let Some(document) = metadata(&config, &path) {
        return Ok(Json(document).into_response());
    }
    security::management(app, ip).await?;
    match path.as_str() {
        "/oauth/register" => clients::register(app, req, ip).await,
        "/oauth/token" => token::token(app, &config, req).await,
        "/oauth/revoke" => token::revoke(app, req).await,
        _ => Err(Error::not_found("not_found", "Unknown endpoint").into()),
    }
}

async fn read_body(req: Request<Body>) -> OResult<(bool, bytes::Bytes)> {
    let json = req
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.trim_start()
                .to_ascii_lowercase()
                .starts_with("application/json")
        });
    let bytes = to_bytes(req.into_body(), MAX_BODY_BYTES)
        .await
        .map_err(|_| OErr::bad("invalid_request", "The request body is too large"))?;
    Ok((json, bytes))
}

/// Request parameters from a form or JSON body (string values only).
async fn parameters(req: Request<Body>) -> OResult<HashMap<String, String>> {
    let (json, bytes) = read_body(req).await?;
    if !json {
        return Ok(url::form_urlencoded::parse(&bytes).into_owned().collect());
    }
    let Ok(Value::Object(map)) = serde_json::from_slice(&bytes) else {
        return Err(OErr::bad(
            "invalid_request",
            "The body must be a JSON object",
        ));
    };
    Ok(map
        .into_iter()
        .filter_map(|(k, v)| match v {
            Value::String(s) => Some((k, s)),
            Value::Number(n) => Some((k, n.to_string())),
            _ => None,
        })
        .collect())
}
