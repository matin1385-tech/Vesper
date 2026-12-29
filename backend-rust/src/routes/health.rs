use axum::{extract::State, http::StatusCode, response::IntoResponse, Json};
use mongodb::bson::doc;
use serde_json::json;
use std::sync::Arc;

use crate::{routes::AppState, s3::check_minio_health};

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
            "service": "shafaq-rust-api-v3",
            "mongodb": mongo_ok,
            "rabbitmq": mq_ok,
            "minio": minio_ok,
        })),
    )
}
