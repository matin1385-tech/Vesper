use axum::{
    extract::{Extension, Path, Query, State},
    http::StatusCode,
    Json,
};
use mongodb::bson::{doc, DateTime as BsonDateTime};
use serde::Deserialize;
use serde_json::Value;
use std::sync::Arc;
use std::time::Duration;

use crate::{
    middleware::{RequestId, REQUEST_ID_HEADER},
    models::MovieDoc,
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
    "all".into()
}

fn default_feed() -> String {
    "top".into()
}

fn default_limit() -> u32 {
    50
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

/// Lazily materializes a lightweight MovieDoc in MongoDB for a live Cinemeta title ONLY when
/// the user saves it to Watchlist or writes a Review (stores direct CDN URLs, zero MinIO downloads).
pub async fn ensure_cinemeta_movie_doc(
    state: &AppState,
    req_id: &str,
    slug: &str,
) -> Result<MovieDoc, ApiError> {
    let col = state.db.collection::<MovieDoc>("movies");
    if let Some(existing) = col
        .find_one(doc! { "slug": slug })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    {
        return Ok(existing);
    }

    let (media_type, imdb_id) = parse_cinemeta_slug(slug)
        .ok_or_else(|| err(StatusCode::NOT_FOUND, "Title not found"))?;
    let meta = fetch_live_meta_json(state, req_id, media_type, imdb_id).await?;

    let get_str = |k: &str| meta.get(k).and_then(|v| v.as_str()).map(str::to_string);
    let get_vec = |k: &str| -> Vec<String> {
        meta.get(k)
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default()
    };

    let now = BsonDateTime::now();
    let new_doc = MovieDoc {
        id: None,
        slug: slug.to_string(),
        title: get_str("title").unwrap_or_else(|| imdb_id.to_string()),
        media_type: media_type.to_string(),
        description: get_str("description").unwrap_or_default(),
        release_year: meta
            .get("release_year")
            .and_then(|v| v.as_i64())
            .unwrap_or(2024) as i32,
        genres: get_vec("genres"),
        rating: meta.get("rating").and_then(|v| v.as_f64()),
        duration_sec: meta
            .get("duration_sec")
            .and_then(|v| v.as_i64())
            .map(|n| n as i32),
        poster_key: get_str("poster_url"),
        backdrop_key: get_str("backdrop_url"),
        trailer_url: get_str("trailer_url"),
        raw_video_key: None,
        hls_master_key: None,
        hls_key_hex: None,
        preview_clip_key: None,
        media_status: "ready".into(),
        transcode_job_id: None,
        actors: get_vec("actors"),
        directors: get_vec("directors"),
        seasons_count: meta
            .get("seasons_count")
            .and_then(|v| v.as_i64())
            .unwrap_or(0) as i32,
        featured: false,
        created_at: Some(now),
        updated_at: Some(now),
    };

    let _ = col.insert_one(&new_doc).await;
    col.find_one(doc! { "slug": slug })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err(StatusCode::INTERNAL_SERVER_ERROR, "Failed to materialize title"))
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
