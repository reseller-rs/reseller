//! Dynamic client registration (RFC 7591).
use super::{
    SCOPE,
    error::{OErr, OResult},
    read_body,
};
use crate::{
    App,
    db::{self, DAY, now},
    error::{Error, Result},
    security,
};
use axum::{
    Json,
    body::Body,
    http::{Request, StatusCode},
    response::{IntoResponse, Response},
};
use serde_json::{Map, Value, json};
use sqlx::{Row, SqliteConnection};
use url::{Host, Url};

const CLIENT_PREFIX: &str = "mcpc_";
/// Most clients kept. Unused registrations are purged first when it is reached.
const MAX_CLIENTS: i64 = 10_000;
const MAX_REDIRECT_URIS: usize = 10;

/// A registered client.
pub(super) struct Client {
    pub id: String,
    pub name: String,
    pub client_uri: Option<String>,
    pub logo_uri: Option<String>,
    pub redirect_uris: Vec<String>,
}

impl Client {
    fn from_row(row: &sqlx::sqlite::SqliteRow) -> Self {
        Self {
            id: row.get("id"),
            name: row.get("name"),
            client_uri: row.get("client_uri"),
            logo_uri: row.get("logo_uri"),
            redirect_uris: serde_json::from_str(row.get("redirect_uris")).unwrap_or_default(),
        }
    }
}

pub(super) async fn find_client(app: &App, id: &str) -> Result<Option<Client>> {
    Ok(sqlx::query("SELECT * FROM oauth_clients WHERE id=?")
        .bind(id)
        .fetch_optional(&app.db)
        .await?
        .map(|row| Client::from_row(&row)))
}

/// Validates a redirect URI: https, http for loopback only, or a private-use
/// custom scheme. No fragments or credentials, and never a scheme that runs
/// code or reads files.
fn check_redirect_uri(raw: &str) -> std::result::Result<(), String> {
    if raw.len() > 2048 {
        return Err("a redirect URI is longer than 2048 characters".into());
    }
    let url = Url::parse(raw).map_err(|_| format!("{raw:?} is not an absolute URI"))?;
    if url.fragment().is_some() || raw.contains('#') {
        return Err("redirect URIs must not contain a fragment".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("redirect URIs must not contain credentials".into());
    }
    match url.scheme() {
        "https" if url.host().is_some() => Ok(()),
        "https" => Err("an https redirect URI needs a host".into()),
        "http" => {
            let loopback = match url.host() {
                Some(Host::Domain(d)) => d.eq_ignore_ascii_case("localhost"),
                Some(Host::Ipv4(ip)) => ip.is_loopback(),
                Some(Host::Ipv6(ip)) => ip.is_loopback(),
                None => false,
            };
            if loopback {
                Ok(())
            } else {
                Err("http redirect URIs are allowed for localhost, 127.0.0.1 and [::1] only".into())
            }
        }
        "javascript" | "data" | "file" | "about" | "vbscript" | "blob" | "ftp" | "ws" | "wss"
        | "mailto" | "tel" => Err(format!("the {} scheme is not allowed", url.scheme())),
        _ => Ok(()),
    }
}

fn metadata_error(description: impl Into<String>) -> OErr {
    OErr::bad("invalid_client_metadata", description)
}

fn optional_url(body: &Map<String, Value>, key: &str, https_only: bool) -> OResult<Option<String>> {
    let Some(value) = body.get(key).filter(|v| !v.is_null()) else {
        return Ok(None);
    };
    let text = value
        .as_str()
        .ok_or_else(|| metadata_error(format!("{key} must be a string")))?;
    let url = Url::parse(text)
        .ok()
        .filter(|u| text.len() <= 2048 && u.host().is_some())
        .filter(|u| u.scheme() == "https" || (!https_only && u.scheme() == "http"))
        .ok_or_else(|| {
            metadata_error(format!(
                "{key} must be an {} URL",
                if https_only { "https" } else { "http(s)" }
            ))
        })?;
    Ok(Some(url.to_string()))
}

fn subset(body: &Map<String, Value>, key: &str, allowed: &[&str]) -> OResult<()> {
    let Some(value) = body.get(key).filter(|v| !v.is_null()) else {
        return Ok(());
    };
    let ok = value.as_array().is_some_and(|a| {
        a.iter()
            .all(|v| v.as_str().is_some_and(|s| allowed.contains(&s)))
    });
    if ok {
        Ok(())
    } else {
        Err(metadata_error(format!(
            "{key} must only contain: {}",
            allowed.join(", ")
        )))
    }
}

/// The distinct, valid `redirect_uris` of a registration.
fn redirect_uris(body: &Map<String, Value>) -> OResult<Vec<String>> {
    let uris = body
        .get("redirect_uris")
        .and_then(Value::as_array)
        .filter(|a| (1..=MAX_REDIRECT_URIS).contains(&a.len()))
        .ok_or_else(|| {
            OErr::bad(
                "invalid_redirect_uri",
                format!("redirect_uris must be an array of 1 to {MAX_REDIRECT_URIS} URIs"),
            )
        })?;
    let mut out: Vec<String> = Vec::new();
    for uri in uris {
        let uri = uri
            .as_str()
            .ok_or_else(|| OErr::bad("invalid_redirect_uri", "redirect_uris must be strings"))?;
        check_redirect_uri(uri).map_err(|m| OErr::bad("invalid_redirect_uri", m))?;
        if !out.iter().any(|u| u == uri) {
            out.push(uri.to_owned());
        }
    }
    Ok(out)
}

fn client_name(body: &Map<String, Value>) -> OResult<String> {
    let name = match body.get("client_name").filter(|v| !v.is_null()) {
        None => String::new(),
        Some(Value::String(s)) => s.trim().to_owned(),
        Some(_) => return Err(metadata_error("client_name must be a string")),
    };
    if name.chars().count() > 100 || name.chars().any(char::is_control) {
        return Err(metadata_error(
            "client_name must be at most 100 characters without control characters",
        ));
    }
    Ok(name)
}

/// Makes room for another client: registrations nobody ever authorized are
/// the first to go.
async fn ensure_capacity(conn: &mut SqliteConnection) -> OResult<()> {
    const COUNT: &str = "SELECT COUNT(*) FROM oauth_clients";
    let count: i64 = sqlx::query_scalar(COUNT).fetch_one(&mut *conn).await?;
    if count < MAX_CLIENTS {
        return Ok(());
    }
    sqlx::query(
        "DELETE FROM oauth_clients WHERE created_at<? AND NOT EXISTS \
         (SELECT 1 FROM oauth_grants WHERE client_id=oauth_clients.id)",
    )
    .bind(now() - DAY)
    .execute(&mut *conn)
    .await?;
    let count: i64 = sqlx::query_scalar(COUNT).fetch_one(&mut *conn).await?;
    if count < MAX_CLIENTS {
        return Ok(());
    }
    Err(OErr::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "temporarily_unavailable",
        "Too many registered clients. Try again later",
    ))
}

pub(super) async fn register(app: &App, req: Request<Body>, ip: &str) -> OResult<Response> {
    security::oauth_register(app, ip).await?;
    let (_, bytes) = read_body(req).await?;
    let Ok(Value::Object(body)) = serde_json::from_slice(&bytes) else {
        return Err(metadata_error("The body must be a JSON object"));
    };
    if let Some(method) = body.get("token_endpoint_auth_method")
        && method != "none"
    {
        return Err(metadata_error(
            "Only public clients are supported: token_endpoint_auth_method must be \"none\"",
        ));
    }
    subset(
        &body,
        "grant_types",
        &["authorization_code", "refresh_token"],
    )?;
    subset(&body, "response_types", &["code"])?;
    let redirect_uris = redirect_uris(&body)?;
    let name = client_name(&body)?;
    let client_uri = optional_url(&body, "client_uri", false)?;
    let logo_uri = optional_url(&body, "logo_uri", true)?;

    let mut conn = app.db.acquire().await?;
    ensure_capacity(&mut conn).await?;
    let id = format!("{CLIENT_PREFIX}{}", db::id());
    let issued = now();
    sqlx::query(
        "INSERT INTO oauth_clients(id,name,client_uri,logo_uri,redirect_uris,created_at,created_ip) \
         VALUES(?,?,?,?,?,?,?)",
    )
    .bind(&id)
    .bind(&name)
    .bind(&client_uri)
    .bind(&logo_uri)
    .bind(serde_json::to_string(&redirect_uris).map_err(Error::internal)?)
    .bind(issued)
    .bind(ip)
    .execute(&mut *conn)
    .await?;
    let mut out = json!({
        "client_id": id,
        "client_id_issued_at": issued,
        "client_name": name,
        "redirect_uris": redirect_uris,
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": "none",
        "scope": SCOPE,
    });
    if let Some(uri) = client_uri {
        out["client_uri"] = uri.into();
    }
    if let Some(uri) = logo_uri {
        out["logo_uri"] = uri.into();
    }
    Ok((StatusCode::CREATED, Json(out)).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redirect_uris_are_checked() {
        for ok in [
            "https://claude.ai/api/mcp/auth_callback",
            "http://localhost:3000/cb",
            "http://127.0.0.1:8080/cb",
            "http://[::1]:9/cb",
            "cursor://anysphere.cursor-retrieval/oauth/user-mcp/callback",
            "vscode://vscode.github-authentication/did-authenticate",
            "com.example.app:/callback",
        ] {
            assert_eq!(check_redirect_uri(ok), Ok(()), "{ok}");
        }
        for bad in [
            "javascript:alert(1)",
            "data:text/html,x",
            "file:///etc/passwd",
            "about:blank",
            "http://example.com/cb",
            "https://example.com/cb#frag",
            "https://user:pw@example.com/cb",
            "/relative",
            "",
        ] {
            assert!(check_redirect_uri(bad).is_err(), "{bad}");
        }
    }
}
