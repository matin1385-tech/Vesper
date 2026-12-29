use axum::{
    extract::{Extension, Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use futures_util::TryStreamExt;
use mongodb::bson::{doc, oid::ObjectId, DateTime as BsonDateTime};
use std::sync::Arc;

use crate::{
    middleware::RequestId,
    models::{CreateReviewRequest, ReviewDoc, ReviewResponse},
    routes::{
        discover::{ensure_cinemeta_movie_doc, parse_cinemeta_slug},
        err, find_movie_by_slug_or_id, require_user, ApiError, AppState,
    },
};

pub async fn list_reviews(
    State(state): State<Arc<AppState>>,
    Path(slug): Path<String>,
) -> Result<Json<Vec<ReviewResponse>>, ApiError> {
    let movie = match find_movie_by_slug_or_id(&state.db, &slug).await {
        Ok(m) => m,
        Err(_) if parse_cinemeta_slug(&slug).is_some() => return Ok(Json(vec![])),
        Err(e) => return Err(e),
    };
    let oid = movie.id.unwrap_or_else(ObjectId::new);

    let cur = state
        .db
        .collection::<ReviewDoc>("reviews")
        .find(doc! { "movie_id": oid })
        .sort(doc! { "updated_at": -1 })
        .limit(50)
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let docs: Vec<ReviewDoc> = cur
        .try_collect()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(
        docs.into_iter()
            .map(|r| ReviewResponse {
                id: r.id.map(|o| o.to_hex()).unwrap_or_default(),
                username: r.username,
                rating: r.rating,
                body: r.body,
                created_at: r.created_at.try_to_rfc3339_string().unwrap_or_default(),
            })
            .collect(),
    ))
}

pub async fn upsert_review(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Json(payload): Json<CreateReviewRequest>,
) -> Result<(StatusCode, Json<ReviewResponse>), ApiError> {
    let user = require_user(&headers, &state)?;
    let movie = if parse_cinemeta_slug(&slug).is_some() {
        ensure_cinemeta_movie_doc(&state, &req_id, &slug).await?
    } else {
        find_movie_by_slug_or_id(&state.db, &slug).await?
    };
    let oid = movie.id.unwrap_or_else(ObjectId::new);

    if !(1..=10).contains(&payload.rating) {
        return Err(err(StatusCode::BAD_REQUEST, "Rating must be between 1 and 10."));
    }
    let body = payload.body.trim().to_string();
    if body.len() < 3 {
        return Err(err(StatusCode::BAD_REQUEST, "Review must be at least 3 characters."));
    }

    let col = state.db.collection::<ReviewDoc>("reviews");
    let now = BsonDateTime::now();
    if let Some(existing) = col
        .find_one(doc! { "user_id": user.id, "movie_id": oid })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    {
        col.update_one(
            doc! { "_id": existing.id.unwrap() },
            doc! { "$set": { "rating": payload.rating, "body": &body, "updated_at": now } },
        )
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

        return Ok((
            StatusCode::OK,
            Json(ReviewResponse {
                id: existing.id.map(|o| o.to_hex()).unwrap_or_default(),
                username: user.username,
                rating: payload.rating,
                body,
                created_at: existing.created_at.try_to_rfc3339_string().unwrap_or_default(),
            }),
        ));
    }

    let rev_id = ObjectId::new();
    let review = ReviewDoc {
        id: Some(rev_id),
        user_id: user.id,
        username: user.username.clone(),
        movie_id: oid,
        rating: payload.rating,
        body: body.clone(),
        created_at: now,
        updated_at: now,
    };
    col.insert_one(&review)
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok((
        StatusCode::CREATED,
        Json(ReviewResponse {
            id: rev_id.to_hex(),
            username: user.username,
            rating: payload.rating,
            body,
            created_at: now.try_to_rfc3339_string().unwrap_or_default(),
        }),
    ))
}
