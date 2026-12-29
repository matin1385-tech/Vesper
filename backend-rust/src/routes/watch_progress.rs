use axum::{
    extract::{Extension, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use futures_util::TryStreamExt;
use mongodb::bson::{doc, oid::ObjectId};
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;

use crate::{
    middleware::RequestId,
    models::{ContinueWatchingItem, EpisodeDoc, MovieDoc, WatchProgressDoc, WatchProgressRequest},
    mq::RK_PROGRESS,
    routes::{episode_to_response, err, movie_to_response, require_user, ApiError, AppState},
};

/// Accepts 15-second playback timestamp heartbeats and enqueues them onto RabbitMQ.
/// The Python batch worker flushes progress into MongoDB via bulk_write to avoid write bottlenecks.
pub async fn record_progress(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    headers: HeaderMap,
    Json(payload): Json<WatchProgressRequest>,
) -> Result<(StatusCode, Json<serde_json::Value>), ApiError> {
    let user = require_user(&headers, &state)?;
    let movie_oid = ObjectId::parse_str(&payload.movie_id)
        .map_err(|_| err(StatusCode::BAD_REQUEST, "Invalid movie_id"))?;
    if let Some(ref ep_id) = payload.episode_id {
        if !ep_id.is_empty() && ObjectId::parse_str(ep_id).is_err() {
            return Err(err(StatusCode::BAD_REQUEST, "Invalid episode_id"));
        }
    }

    let duration = payload.duration_sec.max(1.0);
    let position = payload.position_sec.clamp(0.0, duration);
    let percent = ((position / duration) * 100.0 * 10.0).round() / 10.0;
    let completed = percent >= 95.0;

    let queued = state
        .mq
        .publish_json(
            RK_PROGRESS,
            &json!({
                "request_id": req_id,
                "user_id": user.id.to_hex(),
                "movie_id": movie_oid.to_hex(),
                "episode_id": payload.episode_id.filter(|s| !s.is_empty()),
                "position_sec": position,
                "duration_sec": duration,
                "percent": percent,
                "completed": completed,
            }),
            &req_id,
        )
        .await;

    Ok((
        StatusCode::ACCEPTED,
        Json(json!({
            "queued": queued,
            "percent": percent,
            "completed": completed,
        })),
    ))
}

/// Returns the user's "Continue Watching" row sorted by most recently watched.
pub async fn continue_watching(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<Vec<ContinueWatchingItem>>, ApiError> {
    let user = require_user(&headers, &state)?;
    let col = state.db.collection::<WatchProgressDoc>("watch_progress");
    let cur = col
        .find(doc! { "user_id": user.id, "completed": { "$ne": true }, "position_sec": { "$gt": 0.0 } })
        .sort(doc! { "updated_at": -1 })
        .limit(12)
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let entries: Vec<WatchProgressDoc> = cur
        .try_collect()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if entries.is_empty() {
        return Ok(Json(vec![]));
    }

    let movie_ids: Vec<ObjectId> = entries.iter().map(|e| e.movie_id).collect();
    let episode_ids: Vec<ObjectId> = entries.iter().filter_map(|e| e.episode_id).collect();

    let m_cur = state
        .db
        .collection::<MovieDoc>("movies")
        .find(doc! { "_id": { "$in": &movie_ids } })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let movies_map: HashMap<ObjectId, MovieDoc> = m_cur
        .try_collect::<Vec<_>>()
        .await
        .unwrap_or_default()
        .into_iter()
        .filter_map(|m| m.id.map(|id| (id, m)))
        .collect();

    let ep_map: HashMap<ObjectId, EpisodeDoc> = if !episode_ids.is_empty() {
        let e_cur = state
            .db
            .collection::<EpisodeDoc>("episodes")
            .find(doc! { "_id": { "$in": &episode_ids } })
            .await
            .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        e_cur
            .try_collect::<Vec<_>>()
            .await
            .unwrap_or_default()
            .into_iter()
            .filter_map(|ep| ep.id.map(|id| (id, ep)))
            .collect()
    } else {
        HashMap::new()
    };

    let mut out = Vec::new();
    for entry in entries {
        if let Some(movie) = movies_map.get(&entry.movie_id) {
            let ep = entry
                .episode_id
                .and_then(|eid| ep_map.get(&eid))
                .map(|e| episode_to_response(e.clone(), &state.config));
            out.push(ContinueWatchingItem {
                movie: movie_to_response(movie.clone(), &state.config, None, None),
                episode: ep,
                position_sec: entry.position_sec,
                duration_sec: entry.duration_sec,
                percent: entry.percent,
                updated_at: entry.updated_at.try_to_rfc3339_string().unwrap_or_default(),
            });
        }
    }

    Ok(Json(out))
}
