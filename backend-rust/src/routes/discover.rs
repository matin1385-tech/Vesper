use axum::{
    extract::{Extension, Path, Query, State},
    http::StatusCode,
    Json,
};
use serde::Deserialize;
use serde_json::Value;
use std::sync::Arc;
use std::time::Duration;

use crate::{
    middleware::{RequestId, REQUEST_ID_HEADER},
    routes::{err, ApiError, AppState},
};

#[derive(Debug, Deserialize)]
pub struct DiscoverQuery {
    #[serde(default = "default_media_type")]
    pub media_type: String,
    #[serde(default = "default_feed")]
    pub feed: String,
    pub genre: Option<String>,
    pub search: Option<String>,
    #[serde(default)]
    pub skip: u32,
    #[serde(default = "default_limit")]
    pub limit: u32,
}

fn default_media_type() -> String {
    "movie".into()
}

fn default_feed() -> String {
    "top".into()
}

fn default_limit() -> u32 {
    24
}

/// Parses a live Cinemeta slug like `cm-movie-tt0816692` or `cm-series-tt0903747`.
pub fn parse_cinemeta_slug(slug: &str) -> Option<(&str, &str)> {
    if let Some(id) = slug.strip_prefix("cm-movie-") {
        if !id.is_empty() {
            return Some(("movie", id));
        }
    }
    if let Some(id) = slug.strip_prefix("cm-series-") {
        if !id.is_empty() {
            return Some(("series", id));
        }
    }
    None
}

/// Fetches full live metadata (including trailers & episodes) from the worker's Cinemeta proxy.
pub async fn fetch_live_meta_json(
    state: &AppState,
    req_id: &str,
    media_type: &str,
    imdb_id: &str,
) -> Result<Value, ApiError> {
    let url = format!("{}/discover/meta/{media_type}/{imdb_id}", state.config.worker_url);
    let resp = state
        .http
        .get(&url)
        .header(REQUEST_ID_HEADER, req_id)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Live catalog unavailable: {e}")))?;

    let status = resp.status();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Invalid live metadata response: {e}")))?;

    if status == StatusCode::NOT_FOUND {
        return Err(err(StatusCode::NOT_FOUND, "Title not found in live catalog"));
    }
    if !status.is_success() {
        return Err(err(StatusCode::BAD_GATEWAY, format!("Live metadata error: {body}")));
    }

    Ok(body)
}

/// Live on-demand movie/series catalog powered by keyless Stremio Cinemeta (zero DB writes).
pub async fn list_discover(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    Query(q): Query<DiscoverQuery>,
) -> Result<Json<Value>, ApiError> {
    let url = format!("{}/discover/catalog", state.config.worker_url);
    let mut params: Vec<(&str, String)> = vec![
        ("media_type", q.media_type),
        ("feed", q.feed),
        ("skip", q.skip.to_string()),
        ("limit", q.limit.to_string()),
    ];
    if let Some(g) = q.genre.filter(|s| !s.trim().is_empty()) {
        params.push(("genre", g));
    }
    if let Some(s) = q.search.filter(|s| !s.trim().is_empty()) {
        params.push(("search", s));
    }

    let resp = state
        .http
        .get(&url)
        .query(&params)
        .header(REQUEST_ID_HEADER, &req_id)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Live discover unavailable: {e}")))?;

    let status = resp.status();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Invalid discover response: {e}")))?;

    if !status.is_success() {
        return Err(err(StatusCode::BAD_GATEWAY, format!("Live discover error: {body}")));
    }

    Ok(Json(body))
}

pub async fn get_discover_meta(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    Path((media_type, imdb_id)): Path<(String, String)>,
) -> Result<Json<Value>, ApiError> {
    let meta = fetch_live_meta_json(&state, &req_id, &media_type, &imdb_id).await?;
    Ok(Json(meta))
}
