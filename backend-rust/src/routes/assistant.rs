use axum::{
    body::Body,
    extract::{Extension, State},
    http::{header, StatusCode},
    response::Response,
    Json,
};
use serde_json::json;
use std::sync::Arc;

use crate::{
    middleware::{RequestId, REQUEST_ID_HEADER},
    models::AssistantRequest,
    routes::{err, ApiError, AppState},
};

/// Streams Server-Sent Events (SSE) directly from the Python AI Film Assistant
/// while propagating the X-Request-ID correlation header.
pub async fn stream_assistant(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    Json(payload): Json<AssistantRequest>,
) -> Result<Response, ApiError> {
    let query = payload.query.trim().to_string();
    if query.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "Please enter a query."));
    }

    let url = format!("{}/assistant/stream", state.config.worker_url);
    let upstream = state
        .http
        .post(&url)
        .header(REQUEST_ID_HEADER, &req_id)
        .json(&json!({ "query": query }))
        .send()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Assistant unavailable: {e}")))?;

    if !upstream.status().is_success() {
        return Err(err(StatusCode::BAD_GATEWAY, "Assistant stream failed"));
    }

    let stream = upstream.bytes_stream();
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream")
        .header(header::CACHE_CONTROL, "no-cache")
        .header(REQUEST_ID_HEADER, req_id)
        .body(Body::from_stream(stream))
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}
