//! Errors in RFC 6749 form.
use crate::error::Error;
use axum::{
    Json,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::json;

/// An RFC 6749 error response: `{"error","error_description"}`.
#[derive(Debug)]
pub(super) struct OErr {
    status: StatusCode,
    error: String,
    description: String,
    retry_after: Option<u64>,
}

impl OErr {
    pub(super) fn new(status: StatusCode, error: &str, description: impl Into<String>) -> Self {
        Self {
            status,
            error: error.to_owned(),
            description: description.into(),
            retry_after: None,
        }
    }

    pub(super) fn bad(error: &str, description: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, error, description)
    }
}

impl From<Error> for OErr {
    fn from(e: Error) -> Self {
        Self {
            status: e.status,
            error: e.code.to_owned(),
            description: e.message,
            retry_after: e.retry_after,
        }
    }
}

impl From<sqlx::Error> for OErr {
    fn from(e: sqlx::Error) -> Self {
        Error::from(e).into()
    }
}

impl IntoResponse for OErr {
    fn into_response(self) -> Response {
        let mut response = (
            self.status,
            Json(json!({"error": self.error, "error_description": self.description})),
        )
            .into_response();
        let headers = response.headers_mut();
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        headers.insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
        if let Some(wait) = self.retry_after {
            headers.insert(header::RETRY_AFTER, HeaderValue::from(wait));
        }
        response
    }
}

pub(super) type OResult<T> = std::result::Result<T, OErr>;
