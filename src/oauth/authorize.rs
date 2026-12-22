//! The authorization request and the consent decision.
use super::{
    MAX_BODY_BYTES, SCOPE,
    clients::{Client, find_client},
    ensure_enabled, is_resource, issuer, resource_of,
    token::CODE_PREFIX,
    valid_pkce_string,
};
use crate::{
    App,
    config::Config,
    db::now,
    error::{Error, Result},
    identity::{self, Scope},
    security,
};
use axum::{
    Json,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};
use std::collections::HashMap;
use url::Url;

/// Authorization code lifetime in seconds.
const CODE_TTL: i64 = 600;

/// A validated authorization request.
struct Authz {
    client: Client,
    redirect_uri: String,
    scope: &'static str,
    resource: String,
    challenge: String,
    state: Option<String>,
}

/// Why an authorization request was refused.
enum Reject {
    /// The client or redirect URI cannot be trusted: never redirect.
    Direct(&'static str, String),
    /// Another parameter is wrong: the error goes back to the client.
    Redirect {
        error: &'static str,
        description: String,
        redirect_uri: String,
        state: Option<String>,
    },
    Server(Error),
}

impl From<Error> for Reject {
    fn from(e: Error) -> Self {
        Self::Server(e)
    }
}

impl From<sqlx::Error> for Reject {
    fn from(e: sqlx::Error) -> Self {
        Self::Server(e.into())
    }
}

/// Appends `pairs`, `state` and `iss` (RFC 9207) to a client redirect URI.
fn redirect_to(config: &Config, uri: &str, pairs: &[(&str, &str)], state: Option<&str>) -> String {
    let Ok(mut url) = Url::parse(uri) else {
        return uri.to_owned();
    };
    {
        let mut query = url.query_pairs_mut();
        for (k, v) in pairs {
            query.append_pair(k, v);
        }
        if let Some(state) = state {
            query.append_pair("state", state);
        }
        query.append_pair("iss", issuer(config));
    }
    url.to_string()
}

impl Reject {
    fn into_error(self) -> Error {
        match self {
            Self::Direct(code, message) => Error::bad(message).with_code(code),
            Self::Server(e) => e,
            Self::Redirect { description, .. } => Error::bad(description),
        }
    }

    fn respond(self, config: &Config) -> Response {
        match self {
            Self::Redirect {
                error,
                description,
                redirect_uri,
                state,
            } => {
                let redirect = redirect_to(
                    config,
                    &redirect_uri,
                    &[("error", error), ("error_description", &description)],
                    state.as_deref(),
                );
                let mut body = Error::bad(description).with_code(error).body();
                body["redirect"] = redirect.into();
                (StatusCode::BAD_REQUEST, Json(body)).into_response()
            }
            other => other.into_error().into_response(),
        }
    }
}

async fn parse_authorize(
    app: &App,
    config: &Config,
    query: &str,
) -> std::result::Result<Authz, Reject> {
    let pairs: Vec<(String, String)> = url::form_urlencoded::parse(query.as_bytes())
        .into_owned()
        .collect();
    let mut params: HashMap<&str, &str> = HashMap::new();
    let mut duplicated = false;
    for (k, v) in &pairs {
        duplicated |= params.insert(k, v).is_some();
    }
    let client_id = params.get("client_id").copied().unwrap_or_default();
    let client = if client_id.is_empty() {
        None
    } else {
        find_client(app, client_id).await?
    };
    let Some(client) = client else {
        return Err(Reject::Direct(
            "invalid_client",
            "The client_id is missing or unknown. Register the client first".into(),
        ));
    };
    let redirect_uri = match params.get("redirect_uri").copied() {
        Some(uri) if client.redirect_uris.iter().any(|u| u == uri) => uri.to_owned(),
        None if client.redirect_uris.len() == 1 => client.redirect_uris[0].clone(),
        _ => {
            return Err(Reject::Direct(
                "invalid_redirect_uri",
                "The redirect_uri is missing or does not exactly match a registered URI".into(),
            ));
        }
    };
    let state = params.get("state").map(|s| (*s).to_owned());
    let fail = |error: &'static str, description: &str| Reject::Redirect {
        error,
        description: description.to_owned(),
        redirect_uri: redirect_uri.clone(),
        state: state.clone(),
    };
    if duplicated {
        return Err(fail(
            "invalid_request",
            "A parameter was sent more than once",
        ));
    }
    if state.as_ref().is_some_and(|s| s.len() > 2048) {
        return Err(fail("invalid_request", "state is too long"));
    }
    if params.get("response_type") != Some(&"code") {
        return Err(fail(
            "unsupported_response_type",
            "response_type must be code",
        ));
    }
    let challenge = params.get("code_challenge").copied().unwrap_or_default();
    if !valid_pkce_string(challenge) {
        return Err(fail(
            "invalid_request",
            "code_challenge is required (43 to 128 URL-safe characters)",
        ));
    }
    if params.get("code_challenge_method") != Some(&"S256") {
        return Err(fail(
            "invalid_request",
            "code_challenge_method must be S256",
        ));
    }
    if let Some(scope) = params.get("scope")
        && scope.split_whitespace().any(|s| s != SCOPE)
    {
        return Err(fail("invalid_scope", "The only supported scope is mcp"));
    }
    let resource = resource_of(config);
    if let Some(requested) = params.get("resource")
        && !is_resource(config, requested)
    {
        return Err(fail(
            "invalid_target",
            &format!("resource must be {resource}"),
        ));
    }
    Ok(Authz {
        challenge: challenge.to_owned(),
        scope: SCOPE,
        resource,
        client,
        state: state.clone(),
        redirect_uri: redirect_uri.clone(),
    })
}

fn redirect_host(uri: &str) -> String {
    let Ok(url) = Url::parse(uri) else {
        return String::new();
    };
    let host = url.host_str().unwrap_or_default();
    let port = url.port().map(|p| format!(":{p}")).unwrap_or_default();
    match url.scheme() {
        "http" | "https" => format!("{host}{port}"),
        scheme if host.is_empty() => format!("{scheme}:"),
        scheme => format!("{scheme}://{host}{port}"),
    }
}

/// `GET /oauth/api/authorize?<authorization request>`: validates the request
/// for the consent page.
pub async fn authorize_info(app: &App, req: Request<Body>) -> Result<Response> {
    let config = app.config().await;
    ensure_enabled(&config)?;
    let query = req.uri().query().unwrap_or_default().to_owned();
    let authz = match parse_authorize(app, &config, &query).await {
        Ok(a) => a,
        Err(reject) => return Ok(reject.respond(&config)),
    };
    Ok(Json(json!({
        "client": {
            "client_id": authz.client.id,
            "client_name": authz.client.name,
            "client_uri": authz.client.client_uri,
            "logo_uri": authz.client.logo_uri,
        },
        "redirect_uri": authz.redirect_uri,
        "redirect_host": redirect_host(&authz.redirect_uri),
        "scope": authz.scope,
        "resource": authz.resource,
        "brand": config.branding.name,
    }))
    .into_response())
}

/// The origin of `public_url`, as browsers send it in `Origin`.
fn public_origin(config: &Config) -> String {
    Url::parse(&config.public_url)
        .map(|u| u.origin().ascii_serialization())
        .unwrap_or_default()
}

/// `POST /oauth/api/authorize`: records the user's decision and returns the
/// URL the browser must go to.
pub async fn authorize_decide(app: &App, req: Request<Body>, ip: &str) -> Result<Response> {
    let config = app.config().await;
    ensure_enabled(&config)?;
    if let Some(origin) = req.headers().get(header::ORIGIN)
        && origin.to_str().ok().map(|o| o.trim_end_matches('/'))
            != Some(public_origin(&config).as_str())
    {
        return Err(Error::forbidden(
            "origin_not_allowed",
            "The consent page must be used from this server's own origin",
        ));
    }
    let bytes = to_bytes(req.into_body(), MAX_BODY_BYTES)
        .await
        .map_err(|_| Error::too_large("The request body is too large"))?;
    let body: Value = serde_json::from_slice(&bytes)?;
    let query = body["query"].as_str().unwrap_or_default();
    let decision = body["decision"].as_str().unwrap_or_default();
    if !matches!(decision, "allow" | "deny") {
        return Err(Error::bad("decision must be allow or deny").with_param("decision"));
    }
    let authz = match parse_authorize(app, &config, query).await {
        Ok(a) => a,
        Err(reject) => return Ok(reject.respond(&config)),
    };
    if decision == "deny" {
        let redirect = redirect_to(
            &config,
            &authz.redirect_uri,
            &[
                ("error", "access_denied"),
                ("error_description", "The user denied the request"),
            ],
            authz.state.as_deref(),
        );
        return Ok(Json(json!({"redirect": redirect})).into_response());
    }

    let credential = body["credential"]
        .as_str()
        .map(str::trim)
        .unwrap_or_default();
    if credential.is_empty() {
        return Err(Error::unauthorized(
            "missing_api_key",
            "Enter an API key or dashboard token to authorize",
        ));
    }
    security::check_auth_failures(app, ip).await?;
    let verified = match identity::credential(app, &config, credential, Scope::Manage).await {
        Ok(me) => identity::by_key_id(app, &me.key_id).await,
        Err(e) => Err(e),
    };
    let me = match verified {
        Ok(me) => me,
        Err(e) => {
            if security::is_auth_failure(&e) {
                security::record_auth_failure(app, ip).await;
            }
            return Err(e);
        }
    };
    let code = identity::secret(CODE_PREFIX);
    let pepper = &config.key_pepper;
    sqlx::query(
        "INSERT INTO oauth_codes(code_hash,client_id,key_id,redirect_uri,code_challenge,resource,scope,expires_at) \
         VALUES(?,?,?,?,?,?,?,?)",
    )
    .bind(identity::hash(pepper, &code))
    .bind(&authz.client.id)
    .bind(&me.key_id)
    .bind(&authz.redirect_uri)
    .bind(&authz.challenge)
    .bind(&authz.resource)
    .bind(authz.scope)
    .bind(now() + CODE_TTL)
    .execute(&app.db)
    .await?;
    let redirect = redirect_to(
        &config,
        &authz.redirect_uri,
        &[("code", &code)],
        authz.state.as_deref(),
    );
    Ok(Json(json!({"redirect": redirect})).into_response())
}
