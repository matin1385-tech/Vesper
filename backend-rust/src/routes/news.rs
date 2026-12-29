use axum::{extract::State, http::StatusCode, Json};
use futures_util::TryStreamExt;
use mongodb::bson::doc;
use std::sync::Arc;

use crate::{
    models::{ActivityLogDoc, ActivityLogResponse, NewsDoc, NewsResponse},
    routes::{err, ApiError, AppState},
};

pub async fn list_news(State(state): State<Arc<AppState>>) -> Result<Json<Vec<NewsResponse>>, ApiError> {
    let cur = state
        .db
        .collection::<NewsDoc>("news")
        .find(doc! {})
        .sort(doc! { "published_at": -1 })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let docs: Vec<NewsDoc> = cur
        .try_collect()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(
        docs.into_iter()
            .map(|n| NewsResponse {
                id: n.id.map(|o| o.to_hex()).unwrap_or_default(),
                slug: n.slug,
                title: n.title,
                date_label: n.date_label,
                category: n.category,
                movie_id: n.movie_id.map(|o| o.to_hex()),
                movie_slug: n.movie_slug,
                poster_url: state.config.public_asset_url(&n.poster_key),
                paragraphs: n.paragraphs,
            })
            .collect(),
    ))
}

pub async fn list_activity(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<ActivityLogResponse>>, ApiError> {
    let cur = state
        .db
        .collection::<ActivityLogDoc>("activity_logs")
        .find(doc! {})
        .sort(doc! { "created_at": -1 })
        .limit(50)
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let docs: Vec<ActivityLogDoc> = cur
        .try_collect()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(
        docs.into_iter()
            .map(|d| ActivityLogResponse {
                id: d.id.map(|o| o.to_hex()).unwrap_or_default(),
                request_id: d.request_id,
                event_type: d.event_type,
                username: d.username,
                movie_id: d.movie_id,
                details: d.details,
                created_at: d.created_at.try_to_rfc3339_string().unwrap_or_default(),
            })
            .collect(),
    ))
}
