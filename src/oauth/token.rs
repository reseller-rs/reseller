//! The token and revocation endpoints, and access token authentication.
use super::{
    ACCESS_PREFIX, SCOPE,
    clients::find_client,
    error::{OErr, OResult},
    is_resource, parameters, resource_of, valid_pkce_string,
};
use crate::{
    App,
    config::Config,
    db::{self, DAY, now},
    error::{Error, Result},
    identity::{self, Identity},
};
use axum::{
    Json,
    body::Body,
    http::{Request, StatusCode, header},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::{Row, SqliteConnection};
use std::collections::HashMap;
use subtle::ConstantTimeEq;

const REFRESH_PREFIX: &str = "mcp_rt_";
/// Prefix of authorization codes.
pub(super) const CODE_PREFIX: &str = "mcp_ac_";
/// Access token lifetime in seconds.
const ACCESS_TTL: i64 = 3600;
/// A refresh token expires after this many seconds without use.
const REFRESH_TTL: i64 = 90 * DAY;
const LAST_USED_GRANULARITY: i64 = 60;

/// Whether the key behind a grant still authorizes calls. A blocked, revoked or
/// expired key, or a suspended account, is `false`; server errors propagate so
/// callers never mistake a transient failure for a dead key.
async fn key_active(app: &App, key_id: &str) -> Result<bool> {
    match identity::by_key_id(app, key_id).await {
        Ok(_) => Ok(true),
        Err(e) if e.status.is_server_error() => Err(e),
        Err(_) => Ok(false),
    }
}

fn invalid_grant(description: &str) -> OErr {
    OErr::bad("invalid_grant", description)
}

fn token_response(access: &str, refresh: &str) -> Response {
    (
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::PRAGMA, "no-cache"),
        ],
        Json(json!({
            "access_token": access,
            "token_type": "Bearer",
            "expires_in": ACCESS_TTL,
            "refresh_token": refresh,
            "scope": SCOPE,
        })),
    )
        .into_response()
}

/// Removes expired codes and tokens, and grants left without any token.
async fn sweep(conn: &mut SqliteConnection) -> std::result::Result<(), sqlx::Error> {
    let t = now();
    sqlx::query("DELETE FROM oauth_codes WHERE expires_at<?")
        .bind(t)
        .execute(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM oauth_tokens WHERE expires_at<?")
        .bind(t)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "DELETE FROM oauth_grants WHERE created_at<? AND NOT EXISTS \
         (SELECT 1 FROM oauth_tokens WHERE grant_id=oauth_grants.id)",
    )
    .bind(t - 60)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Inserts a fresh access and refresh token for `grant`.
async fn issue(
    conn: &mut SqliteConnection,
    config: &Config,
    grant: &str,
) -> std::result::Result<Response, sqlx::Error> {
    let access = identity::secret(ACCESS_PREFIX);
    let refresh = identity::secret(REFRESH_PREFIX);
    let t = now();
    for (token, kind, ttl) in [
        (&access, "access", ACCESS_TTL),
        (&refresh, "refresh", REFRESH_TTL),
    ] {
        sqlx::query("INSERT INTO oauth_tokens(hash,grant_id,kind,expires_at) VALUES(?,?,?,?)")
            .bind(identity::hash(&config.key_pepper, token))
            .bind(grant)
            .bind(kind)
            .bind(t + ttl)
            .execute(&mut *conn)
            .await?;
    }
    Ok(token_response(&access, &refresh))
}

pub(super) async fn token(app: &App, config: &Config, req: Request<Body>) -> OResult<Response> {
    let p = parameters(req).await?;
    let get = |k: &str| p.get(k).map(String::as_str).filter(|v| !v.is_empty());
    let client_id =
        get("client_id").ok_or_else(|| OErr::bad("invalid_request", "client_id is required"))?;
    if find_client(app, client_id).await?.is_none() {
        return Err(OErr::new(
            StatusCode::UNAUTHORIZED,
            "invalid_client",
            "Unknown client_id",
        ));
    }
    if let Some(resource) = get("resource")
        && !is_resource(config, resource)
    {
        return Err(OErr::bad(
            "invalid_target",
            format!("resource must be {}", resource_of(config)),
        ));
    }
    match get("grant_type") {
        Some("authorization_code") => exchange_code(app, config, &p, client_id).await,
        Some("refresh_token") => refresh(app, config, &p, client_id).await,
        _ => Err(OErr::bad(
            "unsupported_grant_type",
            "grant_type must be authorization_code or refresh_token",
        )),
    }
}

async fn exchange_code(
    app: &App,
    config: &Config,
    p: &HashMap<String, String>,
    client_id: &str,
) -> OResult<Response> {
    let get = |k: &str| p.get(k).map(String::as_str).filter(|v| !v.is_empty());
    let (Some(code), Some(redirect_uri), Some(verifier)) =
        (get("code"), get("redirect_uri"), get("code_verifier"))
    else {
        return Err(OErr::bad(
            "invalid_request",
            "code, redirect_uri and code_verifier are required",
        ));
    };
    // Single use: the code is gone whatever happens next.
    let row = sqlx::query(
        "DELETE FROM oauth_codes WHERE code_hash=? \
         RETURNING client_id,key_id,redirect_uri,code_challenge,resource,scope,expires_at",
    )
    .bind(identity::hash(&config.key_pepper, code))
    .fetch_optional(&app.db)
    .await?
    .ok_or_else(|| invalid_grant("The authorization code is invalid, expired or already used"))?;
    if row.get::<i64, _>("expires_at") <= now()
        || row.get::<String, _>("client_id") != client_id
        || row.get::<String, _>("redirect_uri") != redirect_uri
    {
        return Err(invalid_grant(
            "The authorization code does not match this client or redirect_uri, or has expired",
        ));
    }
    let computed = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let challenge: String = row.get("code_challenge");
    if !valid_pkce_string(verifier) || !bool::from(computed.as_bytes().ct_eq(challenge.as_bytes()))
    {
        return Err(invalid_grant(
            "The code_verifier does not match the code_challenge",
        ));
    }
    let key_id: String = row.get("key_id");
    if !key_active(app, &key_id).await? {
        return Err(invalid_grant(
            "The key that authorized this client is no longer active",
        ));
    }
    let grant = db::id();
    let mut tx = db::write(&app.db).await?;
    sweep(&mut tx).await?;
    sqlx::query(
        "INSERT INTO oauth_grants(id,client_id,key_id,scope,resource,created_at) VALUES(?,?,?,?,?,?)",
    )
    .bind(&grant)
    .bind(client_id)
    .bind(&key_id)
    .bind(row.get::<String, _>("scope"))
    .bind(row.get::<String, _>("resource"))
    .bind(now())
    .execute(&mut *tx)
    .await?;
    let response = issue(&mut tx, config, &grant).await?;
    tx.commit().await?;
    Ok(response)
}

async fn refresh(
    app: &App,
    config: &Config,
    p: &HashMap<String, String>,
    client_id: &str,
) -> OResult<Response> {
    let token = p
        .get("refresh_token")
        .filter(|v| !v.is_empty())
        .ok_or_else(|| OErr::bad("invalid_request", "refresh_token is required"))?;
    let mut tx = db::write(&app.db).await?;
    let row = sqlx::query(
        "SELECT t.grant_id,t.used,t.expires_at,g.client_id,g.key_id FROM oauth_tokens t \
         JOIN oauth_grants g ON g.id=t.grant_id WHERE t.hash=? AND t.kind='refresh'",
    )
    .bind(identity::hash(&config.key_pepper, token))
    .fetch_optional(&mut *tx)
    .await?
    .filter(|row| row.get::<String, _>("client_id") == client_id)
    .ok_or_else(|| invalid_grant("The refresh token is invalid or expired"))?;
    let grant: String = row.get("grant_id");
    let key_id: String = row.get("key_id");
    let reused = row.get::<i64, _>("used") != 0;
    let expired = row.get::<i64, _>("expires_at") <= now();
    // A server error (the database is briefly unavailable) must not revoke the
    // grant: it fails this refresh and leaves the token usable for a retry.
    let key_ok = !reused && !expired && key_active(app, &key_id).await?;
    if !key_ok {
        // A rotated token shown again means it leaked: revoke the whole grant.
        sqlx::query("DELETE FROM oauth_grants WHERE id=?")
            .bind(&grant)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        return Err(invalid_grant(if reused {
            "The refresh token was already used. The authorization has been revoked"
        } else {
            "The refresh token is invalid or expired"
        }));
    }
    sqlx::query("UPDATE oauth_tokens SET used=1 WHERE hash=?")
        .bind(identity::hash(&config.key_pepper, token))
        .execute(&mut *tx)
        .await?;
    sweep(&mut tx).await?;
    let response = issue(&mut tx, config, &grant).await?;
    tx.commit().await?;
    Ok(response)
}

/// `POST /oauth/revoke` (RFC 7009): revokes the grant a token belongs to.
pub(super) async fn revoke(app: &App, req: Request<Body>) -> OResult<Response> {
    let config = app.config().await;
    let p = parameters(req).await?;
    let token = p
        .get("token")
        .filter(|v| !v.is_empty())
        .ok_or_else(|| OErr::bad("invalid_request", "token is required"))?;
    sqlx::query(
        "DELETE FROM oauth_grants WHERE id IN (SELECT t.grant_id FROM oauth_tokens t \
         JOIN oauth_grants g ON g.id=t.grant_id WHERE t.hash=?1 AND (?2 IS NULL OR g.client_id=?2))",
    )
    .bind(identity::hash(&config.key_pepper, token))
    .bind(p.get("client_id").filter(|v| !v.is_empty()))
    .execute(&app.db)
    .await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(json!({}))).into_response())
}

/// Resolves an OAuth access token presented on `/mcp` into the identity of
/// the key its grant is bound to.
pub async fn authenticate_access(app: &App, config: &Config, token: &str) -> Result<Identity> {
    let invalid = || {
        Error::unauthorized(
            "invalid_token",
            "The access token is invalid, expired or revoked. Authorize again",
        )
    };
    let row = sqlx::query(
        "SELECT t.expires_at,g.id AS grant_id,g.key_id,g.last_used_at FROM oauth_tokens t \
         JOIN oauth_grants g ON g.id=t.grant_id WHERE t.hash=? AND t.kind='access'",
    )
    .bind(identity::hash(&config.key_pepper, token))
    .fetch_optional(&app.db)
    .await?
    .filter(|row| row.get::<i64, _>("expires_at") > now())
    .ok_or_else(invalid)?;
    let identity = identity::by_key_id(app, row.get("key_id"))
        .await
        .map_err(|e| {
            if e.status.is_server_error() {
                e
            } else {
                invalid()
            }
        })?;
    let t = now();
    if row
        .get::<Option<i64>, _>("last_used_at")
        .is_none_or(|last| last <= t - LAST_USED_GRANULARITY)
    {
        sqlx::query("UPDATE oauth_grants SET last_used_at=? WHERE id=?")
            .bind(t)
            .bind(row.get::<String, _>("grant_id"))
            .execute(&app.db)
            .await?;
    }
    Ok(identity)
}
