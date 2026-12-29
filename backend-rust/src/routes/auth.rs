use axum::{
    extract::{Extension, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use mongodb::bson::{doc, oid::ObjectId, DateTime as BsonDateTime};
use serde_json::json;
use std::sync::Arc;

use crate::{
    auth::{create_token, hash_password, verify_password},
    middleware::RequestId,
    models::*,
    mq::RK_EVENT,
    routes::{err, require_user, ApiError, AppState},
};

pub async fn register(
    State(state): State<Arc<AppState>>,
    Extension(RequestId(req_id)): Extension<RequestId>,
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
            return Err(err(
                StatusCode::BAD_REQUEST,
                "Passwords don't match. Type the same password again.",
            ));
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

    let password_hash =
        hash_password(&password).map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let user_id = ObjectId::new();
    let prefs = UserPreferences {
        low_motion: false,
        lang: "en".into(),
    };
    let user = UserDoc {
        id: Some(user_id),
        username: username.clone(),
        email: email.clone(),
        password_hash,
        role: "member".into(),
        preferences: prefs.clone(),
        created_at: BsonDateTime::now(),
    };

    users
        .insert_one(&user)
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let token = create_token(&user_id, &username, &email, "member", &state.config.jwt_secret)
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    state
        .mq
        .publish_json(
            RK_EVENT,
            &json!({
                "request_id": req_id,
                "event_type": "USER_REGISTERED",
                "username": username,
                "movie_id": null,
                "details": format!("email={email}"),
            }),
            &req_id,
        )
        .await;

    Ok((
        StatusCode::CREATED,
        Json(AuthResponse {
            token,
            user: UserResponse {
                id: user_id.to_hex(),
                username,
                email,
                role: "member".into(),
                preferences: prefs,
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
    let token = create_token(
        &uid,
        &user.username,
        &user.email,
        &user.role,
        &state.config.jwt_secret,
    )
    .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    Ok(Json(AuthResponse {
        token,
        user: UserResponse {
            id: uid.to_hex(),
            username: user.username,
            email: user.email,
            role: user.role,
            preferences: user.preferences,
        },
    }))
}

pub async fn me(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<UserResponse>, ApiError> {
    let auth = require_user(&headers, &state)?;
    let users = state.db.collection::<UserDoc>("users");
    let user = users
        .find_one(doc! { "_id": auth.id })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err(StatusCode::UNAUTHORIZED, "User not found"))?;

    Ok(Json(UserResponse {
        id: auth.id.to_hex(),
        username: user.username,
        email: user.email,
        role: user.role,
        preferences: user.preferences,
    }))
}

pub async fn update_preferences(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(payload): Json<UpdatePreferencesRequest>,
) -> Result<Json<UserPreferences>, ApiError> {
    let auth = require_user(&headers, &state)?;
    let users = state.db.collection::<UserDoc>("users");

    let mut set_doc = doc! {};
    if let Some(lm) = payload.low_motion {
        set_doc.insert("preferences.low_motion", lm);
    }
    if let Some(ref lang) = payload.lang {
        if matches!(lang.as_str(), "en" | "fa") {
            set_doc.insert("preferences.lang", lang);
        }
    }

    if !set_doc.is_empty() {
        users
            .update_one(doc! { "_id": auth.id }, doc! { "$set": set_doc })
            .await
            .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }

    let updated = users
        .find_one(doc! { "_id": auth.id })
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err(StatusCode::NOT_FOUND, "User not found"))?;

    Ok(Json(updated.preferences))
}
