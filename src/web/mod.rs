//! HTTP router: health probes, the embedded UI and theme files, security
//! headers and CORS, and dispatch to the APIs, webhooks and the proxy.
mod dispatch;

use crate::{App, assets, error::Result, oauth, theme};
use axum::{
    Json, Router,
    body::Body,
    extract::{ConnectInfo, Path, State},
    http::{HeaderName, HeaderValue, Method, Request, header},
    response::{IntoResponse, Response},
    routing::{any, get},
};
use dispatch::{client_ip, dispatch};
use serde_json::json;
use std::{net::SocketAddr, time::Duration};
use tower_http::{
    cors::{AllowOrigin, Any, CorsLayer},
    set_header::SetResponseHeaderLayer,
};

const CONTENT_SECURITY_POLICY: &str = "default-src 'self'; script-src 'self'; style-src 'self'; \
     connect-src 'self'; img-src 'self' data: https:; font-src 'self'; frame-ancestors 'none'; \
     base-uri 'none'; \
     form-action 'self'";

/// Paths served by the single-page UI.
const PAGES: [&str; 10] = [
    "/",
    "/workspace",
    "/workspace/",
    "/docs",
    "/docs/",
    "/terms",
    "/privacy",
    "/oauth/authorize",
    "/admin",
    "/admin/",
];

/// Builds the application router. CORS is read once here, so CORS changes
/// require a restart.
pub async fn router(app: App) -> Router {
    let config = app.config().await;
    let mut router = Router::new()
        .route("/healthz", get(health))
        .route("/readyz", get(ready))
        .route("/assets/theme.css", get(stylesheet))
        .route("/theme/{*path}", get(theme_file));
    for path in PAGES {
        router = router.route(path, get(page));
    }
    for asset in assets::all() {
        router = router.route(asset.path, get(move || async move { asset.response() }));
    }
    let mut router = router.fallback(dispatch).with_state(app.clone());
    if !config.cors_origin.is_empty() {
        router = router.layer(cors(&config.cors_origin));
    }
    // The OAuth discovery and token endpoints allow any origin (browser-based
    // MCP clients), independently of `cors_origin`, so they sit outside its layer.
    let public = Router::new()
        .route("/.well-known/{*rest}", any(oauth_public))
        .route("/oauth/token", any(oauth_public))
        .route("/oauth/register", any(oauth_public))
        .route("/oauth/revoke", any(oauth_public))
        .with_state(app)
        .layer(public_cors());

    let mut headers = vec![
        (header::CACHE_CONTROL, "no-store"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::CONTENT_SECURITY_POLICY, CONTENT_SECURITY_POLICY),
    ];
    if config.public_url.starts_with("https://") {
        headers.push((header::STRICT_TRANSPORT_SECURITY, "max-age=31536000"));
    }
    headers
        .into_iter()
        .fold(router.merge(public), |router, (name, value)| {
            router.layer(SetResponseHeaderLayer::overriding(
                name,
                HeaderValue::from_static(value),
            ))
        })
}

/// Any origin, no credentials: the metadata, registration, token and
/// revocation endpoints carry no cookies and need no ambient authority.
fn public_cors() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::from(Any))
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            HeaderName::from_static("mcp-protocol-version"),
        ])
        .max_age(Duration::from_secs(600))
}

async fn oauth_public(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    req: Request<Body>,
) -> Response {
    let source = app.config().await.client_ip;
    let ip = client_ip(peer, req.headers(), source).to_string();
    oauth::serve_public(&app, req, &ip).await
}

fn cors(origin: &str) -> CorsLayer {
    let origin = if origin == "*" {
        AllowOrigin::from(Any)
    } else {
        AllowOrigin::exact(origin.parse().expect("cors_origin is validated at load"))
    };
    CorsLayer::new()
        .allow_origin(origin)
        .allow_methods(Any)
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            HeaderName::from_static("x-api-key"),
            HeaderName::from_static("x-admin-token"),
            HeaderName::from_static("mcp-protocol-version"),
            HeaderName::from_static("mcp-method"),
            HeaderName::from_static("mcp-name"),
        ])
        .expose_headers([
            HeaderName::from_static("x-request-id"),
            HeaderName::from_static("x-key-prefix"),
            HeaderName::from_static("x-account-balance-usd"),
            HeaderName::from_static("x-ratelimit-limit-requests"),
            HeaderName::from_static("x-ratelimit-remaining-requests"),
            HeaderName::from_static("x-ratelimit-reset-requests"),
            HeaderName::from_static("ratelimit"),
            HeaderName::from_static("ratelimit-policy"),
            HeaderName::from_static("retry-after-ms"),
            header::RETRY_AFTER,
            header::WWW_AUTHENTICATE,
        ])
}

async fn page(State(app): State<App>) -> impl IntoResponse {
    theme::page(&app).await
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({"status": "ok", "service": "reseller"}))
}

async fn stylesheet(State(app): State<App>) -> Response {
    theme::stylesheet(&app).await
}

async fn theme_file(State(app): State<App>, Path(path): Path<String>) -> Response {
    theme::file(&app, &path).await
}

async fn ready(State(app): State<App>) -> Result<Json<serde_json::Value>> {
    sqlx::query("SELECT 1").execute(&app.db).await?;
    Ok(Json(json!({"status": "ready"})))
}
