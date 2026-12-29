use axum::{
    extract::{Extension, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Arc;
use std::time::Duration;

use crate::{
    middleware::{RequestId, REQUEST_ID_HEADER},
    routes::{err, require_user, ApiError, AppState},
};

#[derive(Debug, Deserialize, Serialize)]
pub struct ImportSyncPayload {
    #[serde(default = "default_source")]
    pub source: String,
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: u32,
    #[serde(default)]
    pub ingest_video: bool,
    #[serde(default = "default_lang")]
    pub lang: String,
}

fn default_source() -> String {
    "all".into()
}

fn default_limit() -> u32 {
    5
}

fn default_lang() -> String {
    "en-US".into()
}

#[derive(Debug, Deserialize, Serialize)]
pub struct EnrichTrailersPayload {
    #[serde(default = "default_enrich_limit")]
    pub limit: u32,
}

fn default_enrich_limit() -> u32 {
    10
}

/// Lists available free external catalog sources (TVmaze, KinoCheck, Internet Archive, optional TMDB).
pub async fn list_sources(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
) -> Result<Json<Value>, ApiError> {
    let url = format!("{}/import/sources", state.config.worker_url);
    let resp = state
        .http
        .get(&url)
        .header(REQUEST_ID_HEADER, &req_id)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Importer worker unavailable: {e}")))?;

    let status = resp.status();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Invalid worker response: {e}")))?;

    if !status.is_success() {
        return Err(err(StatusCode::BAD_GATEWAY, format!("Importer failed: {body}")));
    }

    Ok(Json(body))
}

/// Triggers an automated catalog & poster/trailer sync from free legal sources via the Python worker.
pub async fn sync_catalog(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    headers: HeaderMap,
    Json(payload): Json<ImportSyncPayload>,
) -> Result<Json<Value>, ApiError> {
    let _user = require_user(&headers, &state)?;

    let url = format!("{}/import/sync", state.config.worker_url);
    let resp = state
        .http
        .post(&url)
        .header(REQUEST_ID_HEADER, &req_id)
        .timeout(Duration::from_secs(180))
        .json(&payload)
        .send()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Catalog sync failed: {e}")))?;

    let status = resp.status();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Invalid sync response: {e}")))?;

    if !status.is_success() {
        return Err(err(StatusCode::BAD_GATEWAY, format!("Sync error: {body}")));
    }

    Ok(Json(body))
}

/// Enriches existing catalog titles that are missing official trailers or posters.
pub async fn enrich_trailers(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    headers: HeaderMap,
    Json(payload): Json<EnrichTrailersPayload>,
) -> Result<Json<Value>, ApiError> {
    let _user = require_user(&headers, &state)?;

    let url = format!("{}/import/enrich-trailers", state.config.worker_url);
    let resp = state
        .http
        .post(&url)
        .header(REQUEST_ID_HEADER, &req_id)
        .timeout(Duration::from_secs(120))
        .json(&payload)
        .send()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Trailer enrichment failed: {e}")))?;

    let status = resp.status();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Invalid enrichment response: {e}")))?;

    if !status.is_success() {
        return Err(err(StatusCode::BAD_GATEWAY, format!("Enrichment error: {body}")));
    }

    Ok(Json(body))
}
