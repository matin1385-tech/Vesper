use axum::{
    extract::{Extension, Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use futures_util::TryStreamExt;
use mongodb::bson::{doc, oid::ObjectId, DateTime as BsonDateTime};
use serde_json::json;
use std::sync::Arc;

use crate::{
    middleware::RequestId,
    models::{MovieDoc, MovieResponse, WatchlistDoc},
    mq::RK_EVENT,
    routes::{err, movie_to_response, require_user, ApiError, AppState},
};

pub async fn get_watchlist(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<Vec<MovieResponse>>, ApiError> {
    let user = require_user(&headers, &state)?;
    let cur = state
        .db
        .collection::<WatchlistDoc>("watchlists")
        .find(doc! { "user_id": user.id })
        .sort(doc! { "created_at": -1 })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let entries: Vec<WatchlistDoc> = cur
        .try_collect()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if entries.is_empty() {
        return Ok(Json(vec![]));
    }

    let movie_ids: Vec<ObjectId> = entries.iter().map(|e| e.movie_id).collect();
    let m_cur = state
        .db
        .collection::<MovieDoc>("movies")
        .find(doc! { "_id": { "$in": &movie_ids } })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let movies: Vec<MovieDoc> = m_cur
        .try_collect()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let mut ordered = Vec::with_capacity(movies.len());
    for mid in movie_ids {
        if let Some(m) = movies.iter().find(|m| m.id == Some(mid)) {
            ordered.push(movie_to_response(m.clone(), &state.config, Some(true), None));
        }
    }

    Ok(Json(ordered))
}

pub async fn add_to_watchlist(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let user = require_user(&headers, &state)?;
    let oid = ObjectId::parse_str(&movie_id)
        .map_err(|_| err(StatusCode::NOT_FOUND, "Title not found"))?;

    let movie = state
        .db
        .collection::<MovieDoc>("movies")
        .find_one(doc! { "_id": oid })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err(StatusCode::NOT_FOUND, "Title not found"))?;

    let wl = state.db.collection::<WatchlistDoc>("watchlists");
    let created = if wl
        .find_one(doc! { "user_id": user.id, "movie_id": oid })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .is_none()
    {
        let _ = wl
            .insert_one(WatchlistDoc {
                id: None,
                user_id: user.id,
                movie_id: oid,
                created_at: BsonDateTime::now(),
            })
            .await;

        state
            .mq
            .publish_json(
                RK_EVENT,
                &json!({
                    "request_id": req_id,
                    "event_type": "WATCHLIST_ADDED",
                    "username": user.username,
                    "movie_id": oid.to_hex(),
                    "details": movie.title,
                }),
                &req_id,
            )
            .await;
        true
    } else {
        false
    };

    Ok(Json(json!({
        "saved": true,
        "created": created,
        "movie_id": oid.to_hex(),
        "title": movie.title,
    })))
}

pub async fn remove_from_watchlist(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let user = require_user(&headers, &state)?;
    let oid = ObjectId::parse_str(&movie_id)
        .map_err(|_| err(StatusCode::NOT_FOUND, "Title not found"))?;

    let res = state
        .db
        .collection::<WatchlistDoc>("watchlists")
        .delete_one(doc! { "user_id": user.id, "movie_id": oid })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if res.deleted_count > 0 {
        state
            .mq
            .publish_json(
                RK_EVENT,
                &json!({
                    "request_id": req_id,
                    "event_type": "WATCHLIST_REMOVED",
                    "username": user.username,
                    "movie_id": oid.to_hex(),
                    "details": "",
                }),
                &req_id,
            )
            .await;
    }

    Ok(Json(json!({
        "saved": false,
        "removed": res.deleted_count > 0,
        "movie_id": oid.to_hex(),
    })))
}
