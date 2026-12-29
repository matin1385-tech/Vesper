pub mod assistant;
pub mod auth;
pub mod discover;
pub mod health;
pub mod importer;
pub mod media;
pub mod movies;
pub mod news;
pub mod reviews;
pub mod watch_progress;
pub mod watchlist;

use axum::{http::HeaderMap, http::StatusCode, Json};
use mongodb::{
    bson::{doc, oid::ObjectId},
    Database,
};
use reqwest::Client;
use serde_json::json;

use crate::{
    auth::{extract_optional_user, AuthUser},
    config::Config,
    models::{EpisodeDoc, EpisodeResponse, MovieDoc, MovieResponse},
    mq::RabbitPublisher,
    ws::WatchPartyHub,
};

#[derive(Clone)]
pub struct AppState {
    pub config: Config,
    pub db: Database,
    pub mq: RabbitPublisher,
    pub http: Client,
    pub party_hub: WatchPartyHub,
}

pub type ApiError = (StatusCode, Json<serde_json::Value>);

pub fn err(status: StatusCode, message: impl Into<String>) -> ApiError {
    (status, Json(json!({ "error": message.into() })))
}

pub fn require_user(headers: &HeaderMap, state: &AppState) -> Result<AuthUser, ApiError> {
    extract_optional_user(headers, &state.config.jwt_secret)
        .ok_or_else(|| err(StatusCode::UNAUTHORIZED, "Authentication required"))
}

pub fn movie_to_response(
    doc: MovieDoc,
    cfg: &Config,
    in_watchlist: Option<bool>,
    episodes: Option<Vec<EpisodeResponse>>,
) -> MovieResponse {
    MovieResponse {
        id: doc.id.map(|o| o.to_hex()).unwrap_or_default(),
        slug: doc.slug,
        title: doc.title,
        media_type: doc.media_type,
        description: doc.description,
        release_year: doc.release_year,
        genres: doc.genres,
        rating: doc.rating,
        duration_sec: doc.duration_sec,
        poster_url: cfg.public_asset_url(&doc.poster_key),
        backdrop_url: cfg.public_asset_url(&doc.backdrop_key.or(doc.poster_key)),
        trailer_url: doc.trailer_url,
        preview_clip_url: cfg.public_asset_url(&doc.preview_clip_key),
        has_hls: doc.hls_master_key.is_some() && doc.media_status == "ready",
        media_status: doc.media_status,
        actors: doc.actors,
        directors: doc.directors,
        seasons_count: doc.seasons_count,
        featured: doc.featured,
        in_watchlist,
        episodes,
    }
}

pub fn episode_to_response(doc: EpisodeDoc, cfg: &Config) -> EpisodeResponse {
    EpisodeResponse {
        id: doc.id.map(|o| o.to_hex()).unwrap_or_default(),
        movie_id: doc.movie_id.to_hex(),
        season_number: doc.season_number,
        episode_number: doc.episode_number,
        title: doc.title,
        description: doc.description,
        duration_sec: doc.duration_sec,
        still_url: cfg.public_asset_url(&doc.still_key),
        preview_clip_url: cfg.public_asset_url(&doc.preview_clip_key),
        has_hls: doc.hls_master_key.is_some() && doc.media_status == "ready",
        media_status: doc.media_status,
    }
}

pub async fn find_movie_by_slug_or_id(db: &Database, slug_or_id: &str) -> Result<MovieDoc, ApiError> {
    let col = db.collection::<MovieDoc>("movies");
    if let Some(m) = col
        .find_one(doc! { "slug": slug_or_id })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    {
        return Ok(m);
    }

    if let Ok(oid) = ObjectId::parse_str(slug_or_id) {
        if let Some(m) = col
            .find_one(doc! { "_id": oid })
            .await
            .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        {
            return Ok(m);
        }
    }

    Err(err(StatusCode::NOT_FOUND, "Title not found"))
}
