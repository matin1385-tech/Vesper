mod auth;
mod config;
mod models;
mod mq;
mod routes;
mod s3;

use axum::{
    routing::{delete, get, post},
    Router,
};
use mongodb::{bson::doc, options::IndexOptions, Client as MongoClient, IndexModel};
use std::net::SocketAddr;
use std::sync::Arc;
use tower_http::{cors::CorsLayer, trace::TraceLayer};
use tracing::info;

use config::Config;
use mq::RabbitPublisher;
use routes::AppState;

async fn ensure_indexes(db: &mongodb::Database) {
    let users = db.collection::<mongodb::bson::Document>("users");
    let _ = users
        .create_index(
            IndexModel::builder()
                .keys(doc! { "username": 1 })
                .options(IndexOptions::builder().unique(true).build())
                .build(),
        )
        .await;
    let _ = users
        .create_index(
            IndexModel::builder()
                .keys(doc! { "email": 1 })
                .options(IndexOptions::builder().unique(true).build())
                .build(),
        )
        .await;

    let watchlists = db.collection::<mongodb::bson::Document>("watchlists");
    let _ = watchlists
        .create_index(
            IndexModel::builder()
                .keys(doc! { "user_id": 1, "movie_id": 1 })
                .options(IndexOptions::builder().unique(true).build())
                .build(),
        )
        .await;
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "shafaq_backend=info,tower_http=info".into()),
        )
        .init();

    let cfg = Config::from_env();
    let mongo_client = MongoClient::with_uri_str(&cfg.mongo_uri)
        .await
        .expect("Failed to initialize MongoDB client");
    let db = mongo_client.database(&cfg.mongo_db_name);
    ensure_indexes(&db).await;

    let mq = RabbitPublisher::new(cfg.rabbitmq_url.clone());
    let _ = mq.is_connected().await;

    let http = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .expect("Failed to build HTTP client");

    let addr = SocketAddr::from(([0, 0, 0, 0], cfg.port));
    let state = Arc::new(AppState {
        config: cfg,
        db,
        mq,
        http,
    });

    let app = Router::new()
        .route("/api/health", get(routes::health_check))
        .route("/api/auth/register", post(routes::register))
        .route("/api/auth/login", post(routes::login))
        .route("/api/auth/me", get(routes::me))
        .route("/api/movies", get(routes::list_movies))
        .route("/api/movies/{id}", get(routes::get_movie))
        .route("/api/movies/{id}/poster", post(routes::upload_movie_poster))
        .route("/api/news", get(routes::list_news))
        .route("/api/watchlist", get(routes::get_watchlist))
        .route("/api/watchlist/{movie_id}", post(routes::add_to_watchlist))
        .route("/api/watchlist/{movie_id}", delete(routes::remove_from_watchlist))
        .route("/api/recommend", post(routes::recommend))
        .route("/api/activity", get(routes::list_activity))
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    info!("Shafaq Rust API listening on http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");
    axum::serve(listener, app)
        .await
        .expect("Axum server exited with error");
}
