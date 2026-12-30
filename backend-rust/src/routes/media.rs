use axum::{
    extract::{Extension, Multipart, Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    Json,
};
use mongodb::bson::{doc, oid::ObjectId, DateTime as BsonDateTime};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

use crate::{
    auth::{decode_token_str, extract_optional_user},
    middleware::RequestId,
    models::{EpisodeDoc, MovieDoc},
    mq::RK_TRANSCODE,
    routes::{
        discover::{fetch_live_meta_json, parse_cinemeta_slug},
        err, find_movie_by_slug_or_id, require_user, ApiError, AppState,
    },
    s3::{presign_get_url, put_object},
};

#[derive(Debug, Deserialize)]
pub struct PlaybackQuery {
    pub episode_id: Option<String>,
}

/// Returns short-lived MinIO Presigned URLs for HLS master playlist & preview clip.
/// Video bytes are NEVER proxied through Rust or Python.
pub async fn get_playback_urls(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    Path(slug): Path<String>,
    Query(query): Query<PlaybackQuery>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let movie = match find_movie_by_slug_or_id(&state.db, &slug).await {
        Ok(m) => m,
        Err(db_err) => {
            if let Some((media_type, imdb_id)) = parse_cinemeta_slug(&slug) {
                let meta = fetch_live_meta_json(&state, &req_id, media_type, imdb_id).await?;
                let trailer_url = meta.get("trailer_url").and_then(|v| v.as_str()).map(str::to_string);
                return Ok(Json(json!({
                    "media_id": imdb_id,
                    "media_status": "ready",
                    "hls_url": serde_json::Value::Null,
                    "preview_clip_url": serde_json::Value::Null,
                    "key_url": serde_json::Value::Null,
                    "trailer_url": trailer_url,
                    "expires_in_sec": state.config.minio_presign_ttl_secs,
                })));
            }
            return Err(db_err);
        }
    };
    let ttl = state.config.minio_presign_ttl_secs;

    if let Some(ep_id_str) = query.episode_id.as_deref().filter(|s| !s.is_empty()) {
        let ep_oid = ObjectId::parse_str(ep_id_str)
            .map_err(|_| err(StatusCode::NOT_FOUND, "Episode not found"))?;
        let ep = state
            .db
            .collection::<EpisodeDoc>("episodes")
            .find_one(doc! { "_id": ep_oid })
            .await
            .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "Episode not found"))?;

        let hls_url = if ep.media_status == "ready" {
            ep.hls_master_key
                .as_deref()
                .map(|k| presign_get_url(&state.config, k, ttl))
        } else {
            None
        };
        let preview_url = ep
            .preview_clip_key
            .as_deref()
            .map(|k| presign_get_url(&state.config, k, ttl));
        let key_url = ep
            .hls_key_hex
            .as_ref()
            .map(|_| format!("/api/stream/key/{}", ep_oid.to_hex()));

        return Ok(Json(json!({
            "media_id": ep_oid.to_hex(),
            "media_status": ep.media_status,
            "hls_url": hls_url,
            "preview_clip_url": preview_url,
            "key_url": key_url,
            "trailer_url": movie.trailer_url,
            "expires_in_sec": ttl,
        })));
    }

    let movie_oid = movie.id.unwrap_or_else(ObjectId::new);
    let hls_url = if movie.media_status == "ready" {
        movie
            .hls_master_key
            .as_deref()
            .map(|k| presign_get_url(&state.config, k, ttl))
    } else {
        None
    };
    let preview_url = movie
        .preview_clip_key
        .as_deref()
        .map(|k| presign_get_url(&state.config, k, ttl));
    let key_url = movie
        .hls_key_hex
        .as_ref()
        .map(|_| format!("/api/stream/key/{}", movie_oid.to_hex()));

    Ok(Json(json!({
        "media_id": movie_oid.to_hex(),
        "media_status": movie.media_status,
        "hls_url": hls_url,
        "preview_clip_url": preview_url,
        "key_url": key_url,
        "trailer_url": movie.trailer_url,
        "expires_in_sec": ttl,
    })))
}

#[derive(Debug, Deserialize)]
pub struct KeyQuery {
    pub token: Option<String>,
}

/// Authenticated HLS AES-128 16-byte decryption key endpoint.
pub async fn get_hls_key(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Path(media_id): Path<String>,
    Query(query): Query<KeyQuery>,
) -> Result<impl IntoResponse, ApiError> {
    let authed = extract_optional_user(&headers, &state.config.jwt_secret).or_else(|| {
        query
            .token
            .as_deref()
            .and_then(|t| decode_token_str(t, &state.config.jwt_secret))
    });
    if authed.is_none() {
        return Err(err(StatusCode::UNAUTHORIZED, "Authentication required for HLS key"));
    }

    let oid = ObjectId::parse_str(&media_id)
        .map_err(|_| err(StatusCode::NOT_FOUND, "Media key not found"))?;

    let key_hex = if let Some(m) = state
        .db
        .collection::<MovieDoc>("movies")
        .find_one(doc! { "_id": oid })
        .await
        .ok()
        .flatten()
    {
        m.hls_key_hex
    } else if let Some(ep) = state
        .db
        .collection::<EpisodeDoc>("episodes")
        .find_one(doc! { "_id": oid })
        .await
        .ok()
        .flatten()
    {
        ep.hls_key_hex
    } else {
        None
    };

    let hex_str = key_hex.ok_or_else(|| err(StatusCode::NOT_FOUND, "HLS key not configured"))?;
    let raw_key = hex::decode(hex_str)
        .map_err(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "Corrupt HLS key"))?;

    Ok((
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "application/octet-stream"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        raw_key,
    ))
}

#[derive(Debug, Deserialize)]
pub struct UploadQuery {
    pub episode_id: Option<String>,
}

/// Uploads raw video directly to MinIO and dispatches an idempotent FFmpeg transcode job to RabbitMQ.
pub async fn upload_raw_video(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    Query(query): Query<UploadQuery>,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<serde_json::Value>), ApiError> {
    let user = require_user(&headers, &state)?;
    let movie = find_movie_by_slug_or_id(&state.db, &slug).await?;
    let movie_oid = movie.id.unwrap_or_else(ObjectId::new);

    let mut file_payload: Option<(String, String, Vec<u8>)> = None;
    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| err(StatusCode::BAD_REQUEST, format!("Invalid multipart upload: {e}")))?
    {
        if field.name() == Some("video") {
            let filename = field
                .file_name()
                .unwrap_or("source.mp4")
                .replace(
                    |c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '_' && c != '-',
                    "_",
                );
            let content_type = field.content_type().unwrap_or("video/mp4").to_string();
            let bytes = field
                .bytes()
                .await
                .map_err(|e| err(StatusCode::BAD_REQUEST, format!("Failed reading video: {e}")))?
                .to_vec();
            file_payload = Some((filename, content_type, bytes));
            break;
        }
    }

    let (filename, content_type, bytes) =
        file_payload.ok_or_else(|| err(StatusCode::BAD_REQUEST, "Missing 'video' file field"))?;

    let job_id = Uuid::new_v4().to_string();
    let (target_kind, target_oid) = if let Some(ref ep_str) = query.episode_id {
        let ep_oid = ObjectId::parse_str(ep_str)
            .map_err(|_| err(StatusCode::NOT_FOUND, "Episode not found"))?;
        ("episode", ep_oid)
    } else {
        ("movie", movie_oid)
    };

    let raw_key = format!("raw/{}/{}_{}", target_oid.to_hex(), job_id, filename);
    put_object(&state.http, &state.config, &raw_key, &content_type, bytes)
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, e))?;

    if target_kind == "episode" {
        state
            .db
            .collection::<EpisodeDoc>("episodes")
            .update_one(
                doc! { "_id": target_oid },
                doc! { "$set": {
                    "raw_video_key": &raw_key,
                    "media_status": "processing",
                    "transcode_job_id": &job_id,
                }},
            )
            .await
            .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    } else {
        state
            .db
            .collection::<MovieDoc>("movies")
            .update_one(
                doc! { "_id": target_oid },
                doc! { "$set": {
                    "raw_video_key": &raw_key,
                    "media_status": "processing",
                    "transcode_job_id": &job_id,
                    "updated_at": BsonDateTime::now(),
                }},
            )
            .await
            .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }

    state
        .mq
        .publish_json(
            RK_TRANSCODE,
            &json!({
                "job_id": job_id,
                "request_id": req_id,
                "target_kind": target_kind,
                "target_id": target_oid.to_hex(),
                "movie_slug": movie.slug,
                "raw_video_key": raw_key,
                "uploaded_by": user.username,
            }),
            &req_id,
        )
        .await;

    Ok((
        StatusCode::ACCEPTED,
        Json(json!({
            "job_id": job_id,
            "media_status": "processing",
            "raw_video_key": raw_key,
        })),
    ))
}
