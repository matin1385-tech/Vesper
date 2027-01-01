use axum::{
    extract::{Extension, Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use futures_util::TryStreamExt;
use mongodb::bson::{doc, oid::ObjectId};
use serde::Deserialize;
use std::collections::HashSet;
use std::sync::Arc;

use crate::{
    auth::extract_optional_user,
    middleware::RequestId,
    models::{EpisodeDoc, EpisodeResponse, MovieDoc, MovieResponse, WatchlistDoc},
    routes::{
        discover::{fetch_live_meta_json, parse_cinemeta_slug},
        episode_to_response, err, find_movie_by_slug_or_id, movie_to_response, ApiError, AppState,
    },
};

#[derive(Debug, Deserialize)]
pub struct MovieFilterQuery {
    pub q: Option<String>,
    pub genre: Option<String>,
    pub media_type: Option<String>,
    pub year_min: Option<i32>,
    pub year_max: Option<i32>,
    pub rating_min: Option<f64>,
    pub sort: Option<String>,
}

pub async fn list_movies(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(query): Query<MovieFilterQuery>,
) -> Result<Json<Vec<MovieResponse>>, ApiError> {
    let mut filter = doc! {};
    if let Some(ref mt) = query.media_type {
        if matches!(mt.as_str(), "movie" | "series") {
            filter.insert("media_type", mt);
        }
    }
    if let Some(ref g) = query.genre {
        if !g.trim().is_empty() && g != "all" {
            filter.insert("genres", doc! { "$regex": g.trim(), "$options": "i" });
        }
    }
    if query.year_min.is_some() || query.year_max.is_some() {
        let mut range = doc! {};
        if let Some(ymin) = query.year_min {
            range.insert("$gte", ymin);
        }
        if let Some(ymax) = query.year_max {
            range.insert("$lte", ymax);
        }
        filter.insert("release_year", range);
    }
    if let Some(rmin) = query.rating_min {
        filter.insert("rating", doc! { "$gte": rmin });
    }

    let sort_doc = match query.sort.as_deref() {
        Some("year") | Some("newest") => doc! { "release_year": -1, "rating": -1 },
        Some("title") => doc! { "title": 1 },
        Some("rating") => doc! { "rating": -1, "release_year": -1 },
        _ => doc! { "featured": -1, "rating": -1, "release_year": -1 },
    };

    let col = state.db.collection::<MovieDoc>("movies");
    let cursor = col
        .find(filter)
        .sort(sort_doc)
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let mut docs: Vec<MovieDoc> = cursor
        .try_collect()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if let Some(q) = query.q.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let needle = q.to_lowercase();
        docs.retain(|m| {
            m.title.to_lowercase().contains(&needle)
                || m.description.to_lowercase().contains(&needle)
                || m.release_year.to_string().contains(&needle)
                || m.genres.iter().any(|g| g.to_lowercase().contains(&needle))
                || m.actors.iter().any(|a| a.to_lowercase().contains(&needle))
                || m.directors.iter().any(|d| d.to_lowercase().contains(&needle))
        });
    }

    let saved_ids: Option<HashSet<ObjectId>> =
        if let Some(user) = extract_optional_user(&headers, &state.config.jwt_secret) {
            let wl = state.db.collection::<WatchlistDoc>("watchlists");
            let cur = wl.find(doc! { "user_id": user.id }).await.ok();
            if let Some(c) = cur {
                let items: Vec<WatchlistDoc> = c.try_collect().await.unwrap_or_default();
                Some(items.into_iter().map(|w| w.movie_id).collect())
            } else {
                Some(HashSet::new())
            }
        } else {
            None
        };

    let res = docs
        .into_iter()
        .map(|m| {
            let in_wl = saved_ids
                .as_ref()
                .map(|set| m.id.map(|id| set.contains(&id)).unwrap_or(false));
            movie_to_response(m, &state.config, in_wl, None)
        })
        .collect();

    Ok(Json(res))
}

pub async fn get_movie(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    headers: HeaderMap,
    Path(slug): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let movie = match find_movie_by_slug_or_id(&state.db, &slug).await {
        Ok(m) => m,
        Err(db_err) => {
            if let Some((media_type, imdb_id)) = parse_cinemeta_slug(&slug) {
                let meta = fetch_live_meta_json(&state, &req_id, media_type, imdb_id).await?;
                return Ok(Json(meta));
            }
            return Err(db_err);
        }
    };
    let oid = movie.id.unwrap_or_else(ObjectId::new);

    let in_wl = if let Some(user) = extract_optional_user(&headers, &state.config.jwt_secret) {
        let wl = state.db.collection::<WatchlistDoc>("watchlists");
        Some(
            wl.find_one(doc! { "user_id": user.id, "movie_id": oid })
                .await
                .unwrap_or(None)
                .is_some(),
        )
    } else {
        Some(false)
    };

    let episodes = if movie.media_type == "series" {
        let ep_col = state.db.collection::<EpisodeDoc>("episodes");
        let cur = ep_col
            .find(doc! { "movie_id": oid })
            .sort(doc! { "season_number": 1, "episode_number": 1 })
            .await
            .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        let mut eps: Vec<EpisodeDoc> = cur
            .try_collect()
            .await
            .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

        // Lazily hydrate seasons & episodes ONCE for mirrored Cinemeta series when first opened
        if eps.is_empty() && movie.slug.starts_with("cm-series-") {
            let hydrate_url = format!(
                "{}/discover/hydrate-series/{}",
                state.config.worker_url, movie.slug
            );
            let _ = state
                .http
                .post(&hydrate_url)
                .header(crate::middleware::REQUEST_ID_HEADER, &req_id)
                .timeout(std::time::Duration::from_secs(15))
                .send()
                .await;
            if let Ok(cur2) = ep_col
                .find(doc! { "movie_id": oid })
                .sort(doc! { "season_number": 1, "episode_number": 1 })
                .await
            {
                if let Ok(hydrated) = cur2.try_collect::<Vec<EpisodeDoc>>().await {
                    eps = hydrated;
                }
            }
        }

        Some(
            eps.into_iter()
                .map(|e| episode_to_response(e, &state.config))
                .collect(),
        )
    } else {
        None
    };

    let resp = movie_to_response(movie, &state.config, in_wl, episodes);
    let val = serde_json::to_value(resp)
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(val))
}

pub async fn list_episodes(
    State(state): State<Arc<AppState>>,
    Path(slug): Path<String>,
) -> Result<Json<Vec<EpisodeResponse>>, ApiError> {
    let movie = find_movie_by_slug_or_id(&state.db, &slug).await?;
    let oid = movie.id.unwrap_or_else(ObjectId::new);

    let ep_col = state.db.collection::<EpisodeDoc>("episodes");
    let cur = ep_col
        .find(doc! { "movie_id": oid })
        .sort(doc! { "season_number": 1, "episode_number": 1 })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let eps: Vec<EpisodeDoc> = cur
        .try_collect()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(
        eps.into_iter()
            .map(|e| episode_to_response(e, &state.config))
            .collect(),
    ))
}
