use axum::{
    extract::{Multipart, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use futures_util::TryStreamExt;
use mongodb::{
    bson::{doc, oid::ObjectId, DateTime as BsonDateTime},
    Database,
};
use reqwest::Client;
use serde::Deserialize;
use serde_json::json;
use std::collections::HashSet;
use std::sync::Arc;

use crate::{
    auth::{create_token, extract_optional_user, hash_password, verify_password, AuthUser},
    config::Config,
    models::*,
    mq::{AppEvent, RabbitPublisher},
    s3::{check_minio_health, put_object},
};

#[derive(Clone)]
pub struct AppState {
    pub config: Config,
    pub db: Database,
    pub mq: RabbitPublisher,
    pub http: Client,
}

type ApiError = (StatusCode, Json<serde_json::Value>);

fn err(status: StatusCode, message: impl Into<String>) -> ApiError {
    (status, Json(json!({ "error": message.into() })))
}

fn require_user(headers: &HeaderMap, state: &AppState) -> Result<AuthUser, ApiError> {
    extract_optional_user(headers, &state.config.jwt_secret)
        .ok_or_else(|| err(StatusCode::UNAUTHORIZED, "Authentication required"))
}

fn movie_to_response(doc: MovieDoc, cfg: &Config, in_watchlist: Option<bool>) -> MovieResponse {
    MovieResponse {
        id: doc.id.map(|o| o.to_hex()).unwrap_or_default(),
        title: doc.title,
        description: doc.description,
        year: doc.year,
        genre: doc.genre,
        poster_url: cfg.poster_url(&doc.poster_key),
        trailer_url: doc.trailer_url,
        video_url: doc.video_url,
        imdb_rating: doc.imdb_rating,
        actors: doc.actors,
        directors: doc.directors,
        featured: doc.featured,
        in_watchlist,
    }
}

pub async fn health_check(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let mongo_ok = state.db.run_command(doc! { "ping": 1 }).await.is_ok();
    let mq_ok = state.mq.is_connected().await;
    let minio_ok = check_minio_health(&state.http, &state.config).await;

    let status = if mongo_ok {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };

    (
        status,
        Json(json!({
            "status": if mongo_ok && mq_ok && minio_ok { "ok" } else { "degraded" },
            "service": "shafaq-rust-api",
            "mongodb": mongo_ok,
            "rabbitmq": mq_ok,
            "minio": minio_ok,
        })),
    )
}

pub async fn register(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<RegisterRequest>,
) -> Result<(StatusCode, Json<AuthResponse>), ApiError> {
    let username = payload.username.trim().to_string();
    let email = payload.email.trim().to_lowercase();
    let password = payload.password;

    if username.len() < 3 {
        return Err(err(StatusCode::BAD_REQUEST, "Username must be at least 3 characters."));
    }
    if !email.contains('@') || !email.contains('.') {
        return Err(err(StatusCode::BAD_REQUEST, "Please enter a valid email address."));
    }
    if password.len() < 8 {
        return Err(err(StatusCode::BAD_REQUEST, "Password must be at least 8 characters."));
    }
    if let Some(confirm) = payload.password_confirm {
        if confirm != password {
            return Err(err(StatusCode::BAD_REQUEST, "Passwords don't match. Type the same password again."));
        }
    }

    let users = state.db.collection::<UserDoc>("users");
    if users
        .find_one(doc! { "username": &username })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .is_some()
    {
        return Err(err(StatusCode::CONFLICT, "This username is already taken."));
    }
    if users
        .find_one(doc! { "email": &email })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .is_some()
    {
        return Err(err(StatusCode::CONFLICT, "An account with this email already exists."));
    }

    let password_hash = hash_password(&password)
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let user_id = ObjectId::new();
    let user = UserDoc {
        id: Some(user_id),
        username: username.clone(),
        email: email.clone(),
        password_hash,
        created_at: BsonDateTime::now(),
    };

    users
        .insert_one(&user)
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let token = create_token(&user_id, &username, &email, &state.config.jwt_secret)
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    state
        .mq
        .publish(AppEvent {
            event_type: "USER_REGISTERED".into(),
            username: username.clone(),
            movie_id: None,
            movie_title: String::new(),
            poster_key: None,
            details: format!("email={email}"),
        })
        .await;

    Ok((
        StatusCode::CREATED,
        Json(AuthResponse {
            token,
            user: UserResponse {
                id: user_id.to_hex(),
                username,
                email,
            },
        }),
    ))
}

pub async fn login(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<LoginRequest>,
) -> Result<Json<AuthResponse>, ApiError> {
    let username = payload.username.trim();
    if username.is_empty() || payload.password.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "Username and password are required."));
    }

    let users = state.db.collection::<UserDoc>("users");
    let user = users
        .find_one(doc! { "$or": [ { "username": username }, { "email": username.to_lowercase() } ] })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err(StatusCode::UNAUTHORIZED, "Invalid username or password."))?;

    if !verify_password(&payload.password, &user.password_hash) {
        return Err(err(StatusCode::UNAUTHORIZED, "Invalid username or password."));
    }

    let uid = user.id.unwrap_or_else(ObjectId::new);
    let token = create_token(&uid, &user.username, &user.email, &state.config.jwt_secret)
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    Ok(Json(AuthResponse {
        token,
        user: UserResponse {
            id: uid.to_hex(),
            username: user.username,
            email: user.email,
        },
    }))
}

pub async fn me(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<UserResponse>, ApiError> {
    let user = require_user(&headers, &state)?;
    Ok(Json(UserResponse {
        id: user.id.to_hex(),
        username: user.username,
        email: user.email,
    }))
}

#[derive(Debug, Deserialize)]
pub struct MovieQuery {
    pub q: Option<String>,
}

pub async fn list_movies(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Query(query): Query<MovieQuery>,
) -> Result<Json<Vec<MovieResponse>>, ApiError> {
    let movies_col = state.db.collection::<MovieDoc>("movies");
    let cursor = movies_col
        .find(doc! {})
        .sort(doc! { "featured": -1, "imdb_rating": -1, "title": 1 })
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
                || m.genre.to_lowercase().contains(&needle)
                || m.year.to_string().contains(&needle)
                || m.description.to_lowercase().contains(&needle)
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

    let result = docs
        .into_iter()
        .map(|m| {
            let in_wl = saved_ids
                .as_ref()
                .map(|set| m.id.map(|id| set.contains(&id)).unwrap_or(false));
            movie_to_response(m, &state.config, in_wl)
        })
        .collect();

    Ok(Json(result))
}

pub async fn get_movie(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<Json<MovieResponse>, ApiError> {
    let oid = ObjectId::parse_str(&id)
        .map_err(|_| err(StatusCode::NOT_FOUND, "Movie not found"))?;
    let movies_col = state.db.collection::<MovieDoc>("movies");
    let movie = movies_col
        .find_one(doc! { "_id": oid })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err(StatusCode::NOT_FOUND, "Movie not found"))?;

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

    Ok(Json(movie_to_response(movie, &state.config, in_wl)))
}

pub async fn upload_movie_poster(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(id): Path<String>,
    mut multipart: Multipart,
) -> Result<Json<MovieResponse>, ApiError> {
    let user = require_user(&headers, &state)?;
    let oid = ObjectId::parse_str(&id)
        .map_err(|_| err(StatusCode::NOT_FOUND, "Movie not found"))?;

    let movies_col = state.db.collection::<MovieDoc>("movies");
    let movie = movies_col
        .find_one(doc! { "_id": oid })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err(StatusCode::NOT_FOUND, "Movie not found"))?;

    let mut uploaded_bytes: Option<(String, String, Vec<u8>)> = None;
    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| err(StatusCode::BAD_REQUEST, format!("Invalid multipart upload: {e}")))?
    {
        if field.name() == Some("poster") {
            let filename = field
                .file_name()
                .unwrap_or("poster.jpg")
                .replace(|c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '_' && c != '-', "_");
            let content_type = field
                .content_type()
                .unwrap_or("image/jpeg")
                .to_string();
            let data = field
                .bytes()
                .await
                .map_err(|e| err(StatusCode::BAD_REQUEST, format!("Failed reading file: {e}")))?
                .to_vec();
            uploaded_bytes = Some((filename, content_type, data));
            break;
        }
    }

    let (filename, content_type, bytes) =
        uploaded_bytes.ok_or_else(|| err(StatusCode::BAD_REQUEST, "Missing 'poster' file field"))?;

    let object_key = format!("posters/{}_{}", oid.to_hex(), filename);
    put_object(&state.http, &state.config, &object_key, &content_type, bytes)
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, e))?;

    movies_col
        .update_one(
            doc! { "_id": oid },
            doc! { "$set": { "poster_key": &object_key } },
        )
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    state
        .mq
        .publish(AppEvent {
            event_type: "POSTER_UPLOADED".into(),
            username: user.username,
            movie_id: Some(oid.to_hex()),
            movie_title: movie.title.clone(),
            poster_key: Some(object_key.clone()),
            details: format!("Uploaded to MinIO as {object_key}"),
        })
        .await;

    let mut updated = movie;
    updated.poster_key = Some(object_key);
    Ok(Json(movie_to_response(updated, &state.config, None)))
}

pub async fn list_news(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<NewsResponse>>, ApiError> {
    let news_col = state.db.collection::<NewsDoc>("news");
    let cursor = news_col
        .find(doc! {})
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let docs: Vec<NewsDoc> = cursor
        .try_collect()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let items = docs
        .into_iter()
        .map(|n| NewsResponse {
            id: n.id.map(|o| o.to_hex()).unwrap_or_default(),
            title: n.title,
            date_label: n.date_label,
            category: n.category,
            movie_id: n.movie_id.map(|o| o.to_hex()),
            movie_title: n.movie_title,
            poster_url: state.config.poster_url(&n.poster_key),
            paragraphs: n.paragraphs,
        })
        .collect();

    Ok(Json(items))
}

pub async fn get_watchlist(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<Vec<MovieResponse>>, ApiError> {
    let user = require_user(&headers, &state)?;
    let wl_col = state.db.collection::<WatchlistDoc>("watchlists");
    let cur = wl_col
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
    let movies_col = state.db.collection::<MovieDoc>("movies");
    let m_cur = movies_col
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
            ordered.push(movie_to_response(m.clone(), &state.config, Some(true)));
        }
    }

    Ok(Json(ordered))
}

pub async fn add_to_watchlist(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(movie_id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let user = require_user(&headers, &state)?;
    let oid = ObjectId::parse_str(&movie_id)
        .map_err(|_| err(StatusCode::NOT_FOUND, "Movie not found"))?;

    let movies_col = state.db.collection::<MovieDoc>("movies");
    let movie = movies_col
        .find_one(doc! { "_id": oid })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err(StatusCode::NOT_FOUND, "Movie not found"))?;

    let wl_col = state.db.collection::<WatchlistDoc>("watchlists");
    let existing = wl_col
        .find_one(doc! { "user_id": user.id, "movie_id": oid })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let created = if existing.is_none() {
        let _ = wl_col
            .insert_one(WatchlistDoc {
                id: None,
                user_id: user.id,
                movie_id: oid,
                created_at: BsonDateTime::now(),
            })
            .await;

        state
            .mq
            .publish(AppEvent {
                event_type: "WATCHLIST_ADDED".into(),
                username: user.username,
                movie_id: Some(oid.to_hex()),
                movie_title: movie.title.clone(),
                poster_key: None,
                details: String::new(),
            })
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
    headers: HeaderMap,
    Path(movie_id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let user = require_user(&headers, &state)?;
    let oid = ObjectId::parse_str(&movie_id)
        .map_err(|_| err(StatusCode::NOT_FOUND, "Movie not found"))?;

    let movies_col = state.db.collection::<MovieDoc>("movies");
    let title = movies_col
        .find_one(doc! { "_id": oid })
        .await
        .ok()
        .flatten()
        .map(|m| m.title)
        .unwrap_or_default();

    let wl_col = state.db.collection::<WatchlistDoc>("watchlists");
    let res = wl_col
        .delete_one(doc! { "user_id": user.id, "movie_id": oid })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if res.deleted_count > 0 {
        state
            .mq
            .publish(AppEvent {
                event_type: "WATCHLIST_REMOVED".into(),
                username: user.username,
                movie_id: Some(oid.to_hex()),
                movie_title: title.clone(),
                poster_key: None,
                details: String::new(),
            })
            .await;
    }

    Ok(Json(json!({
        "saved": false,
        "removed": res.deleted_count > 0,
        "movie_id": oid.to_hex(),
        "title": title,
    })))
}

pub async fn recommend(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<RecommendRequest>,
) -> Result<Json<RecommendResponse>, ApiError> {
    let query = payload.query.trim().to_string();
    if query.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, "Please describe what you feel like watching."));
    }

    let url = format!("{}/recommend", state.config.recommender_url);
    if let Ok(resp) = state
        .http
        .post(&url)
        .json(&json!({ "query": query }))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(parsed) = resp.json::<RecommendResponse>().await {
                return Ok(Json(parsed));
            }
        }
    }

    // Graceful fallback directly from MongoDB if Python recommender is temporarily restarting
    let movies_col = state.db.collection::<MovieDoc>("movies");
    let cur = movies_col
        .find(doc! {})
        .sort(doc! { "imdb_rating": -1 })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let all: Vec<MovieDoc> = cur
        .try_collect()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let q_low = query.to_lowercase();
    let matches: Vec<RecommendItem> = all
        .into_iter()
        .filter(|m| {
            m.title.to_lowercase().contains(&q_low)
                || m.genre.to_lowercase().contains(&q_low)
                || m.description.to_lowercase().contains(&q_low)
        })
        .take(3)
        .map(|m| RecommendItem {
            id: m.id.map(|o| o.to_hex()).unwrap_or_default(),
            title: m.title,
            year: m.year,
            genre: m.genre,
            imdb_rating: m.imdb_rating,
            poster_url: state.config.poster_url(&m.poster_key),
            reason: None,
        })
        .collect();

    let reply = if matches.is_empty() {
        "I couldn't match that yet. Try a mood or genre like sci-fi, mystery, crime, comedy, or thriller.".into()
    } else {
        "You might like these:".into()
    };

    Ok(Json(RecommendResponse {
        reply,
        movies: matches,
    }))
}

pub async fn list_activity(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<ActivityLogResponse>>, ApiError> {
    let col = state.db.collection::<ActivityLogDoc>("activity_logs");
    let cur = col
        .find(doc! {})
        .sort(doc! { "created_at": -1 })
        .limit(50)
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let docs: Vec<ActivityLogDoc> = cur
        .try_collect()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let items = docs
        .into_iter()
        .map(|d| ActivityLogResponse {
            id: d.id.map(|o| o.to_hex()).unwrap_or_default(),
            event_type: d.event_type,
            username: d.username,
            movie_title: d.movie_title,
            details: d.details,
            created_at: d.created_at.try_to_rfc3339_string().unwrap_or_default(),
        })
        .collect();

    Ok(Json(items))
}
