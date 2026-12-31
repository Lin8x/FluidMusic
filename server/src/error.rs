use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};

/// An API error, returned as `{"error": "..."}` with a status code.
#[derive(Debug)]
pub struct ApiError {
    pub status: StatusCode,
    pub message: String,
}

impl ApiError {
    pub fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }
    pub fn not_found(what: &str) -> Self {
        Self::new(StatusCode::NOT_FOUND, format!("{what} not found"))
    }
    pub fn bad_request(msg: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, msg)
    }
    pub fn unauthorized() -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "missing or invalid token")
    }
    pub fn forbidden() -> Self {
        Self::new(StatusCode::FORBIDDEN, "not allowed for this token")
    }
    pub fn internal(err: impl std::fmt::Display) -> Self {
        tracing::error!("internal error: {err}");
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "internal error")
    }
}

impl From<fluidmusic_core::Error> for ApiError {
    fn from(e: fluidmusic_core::Error) -> Self {
        Self::internal(e)
    }
}

impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        Self::internal(e)
    }
}

impl From<crate::links::LinkError> for ApiError {
    fn from(e: crate::links::LinkError) -> Self {
        use crate::links::LinkError as L;
        let status = match &e {
            L::NoDevice | L::Gone => StatusCode::NOT_FOUND,
            L::BadCode | L::Invalid(_) | L::TooMuch => StatusCode::BAD_REQUEST,
            L::Closed | L::NeedsRoot => StatusCode::FORBIDDEN,
            L::RootSet => StatusCode::CONFLICT,
            _ => return Self::internal(e),
        };
        Self::new(status, e.to_string())
    }
}

impl From<tokio::task::JoinError> for ApiError {
    fn from(e: tokio::task::JoinError) -> Self {
        Self::internal(e)
    }
}

impl From<std::io::Error> for ApiError {
    fn from(e: std::io::Error) -> Self {
        Self::internal(e)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(serde_json::json!({ "error": self.message })),
        )
            .into_response()
    }
}

pub type ApiResult<T> = Result<T, ApiError>;
