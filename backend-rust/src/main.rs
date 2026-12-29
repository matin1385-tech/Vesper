mod auth;
mod config;
mod middleware;
mod models;
mod mq;
mod routes;
mod s3;
mod ws;

use axum::{
    extract::DefaultBodyLimit,
    middleware as axum_mw,
    routing::{delete, get, patch, post},
    Router,
};
use mongodb::{bson::doc, options::IndexOptions, Client as MongoClient, IndexModel};
use std::net::SocketAddr;
use std::sync::Arc;
use tower_http::cors::CorsLayer;
use tracing::info;

use config::Config;
use mq::RabbitPublisher;
use routes::AppState;
use ws::WatchPartyHub;

async fn ensure_indexes(db: &mongodb::Database) {
    // movies: unique slug + compound (genres, release_year, rating) + (media_type, rating)
    let movies = db.collection::<mongodb::bson::Document>("movies");
    let _ = movies
        .create_index(
            IndexModel::builder()
                .keys(doc! { "slug": 1 })
                .options(IndexOptions::builder().unique(true).build())
                .build(),
        )
        .await;
    let _ = movies
        .create_index(
            IndexModel::builder()
                .keys(doc! { "genres": 1, "release_year": -1, "rating": -1 })
                .build(),
        )
        .await;
    let _ = movies
        .create_index(IndexModel::builder().keys(doc! { "media_type": 1, "rating": -1 }).build())
        .await;

    // episodes: unique (movie_id, season_number, episode_number)
    let episodes = db.collection::<mongodb::bson::Document>("episodes");
    let _ = episodes
        .create_index(
            IndexModel::builder()
                .keys(doc! { "movie_id": 1, "season_number": 1, "episode_number": 1 })
                .options(IndexOptions::builder().unique(true).build())
                .build(),
        )
        .await;

    // users: unique username & email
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

    // watchlists: unique (user_id, movie_id)
    let watchlists = db.collection::<mongodb::bson::Document>("watchlists");
    let _ = watchlists
        .create_index(
            IndexModel::builder()
                .keys(doc! { "user_id": 1, "movie_id": 1 })
                .options(IndexOptions::builder().unique(true).build())
                .build(),
        )
        .await;

    // watch_progress: unique (user_id, movie_id, episode_id) + (user_id, updated_at)
    let progress = db.collection::<mongodb::bson::Document>("watch_progress");
    let _ = progress
        .create_index(
            IndexModel::builder()
                .keys(doc! { "user_id": 1, "movie_id": 1, "episode_id": 1 })
                .options(IndexOptions::builder().unique(true).build())
                .build(),
        )
        .await;
    let _ = progress
        .create_index(
            IndexModel::builder()
                .keys(doc! { "user_id": 1, "updated_at": -1 })
                .build(),
        )
        .await;

    // reviews: unique (user_id, movie_id) + (movie_id, created_at)
    let reviews = db.collection::<mongodb::bson::Document>("reviews");
    let _ = reviews
        .create_index(
            IndexModel::builder()
                .keys(doc! { "user_id": 1, "movie_id": 1 })
                .options(IndexOptions::builder().unique(true).build())
                .build(),
        )
        .await;
    let _ = reviews
        .create_index(
            IndexModel::builder()
                .keys(doc! { "movie_id": 1, "created_at": -1 })
                .build(),
        )
        .await;

    // news & activity_logs
    let news = db.collection::<mongodb::bson::Document>("news");
    let _ = news
        .create_index(
            IndexModel::builder()
                .keys(doc! { "slug": 1 })
                .options(IndexOptions::builder().unique(true).build())
                .build(),
        )
        .await;

    let logs = db.collection::<mongodb::bson::Document>("activity_logs");
    let _ = logs
        .create_index(IndexModel::builder().keys(doc! { "request_id": 1 }).build())
        .await;
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "vesper_backend=info".into()),
        )
        .init();

    let cfg = Config::from_env();
    let mongo_client = MongoClient::with_uri_str(&cfg.mongo_uri)
        .await
        .expect("Failed to connect MongoDB client");
    let db = mongo_client.database(&cfg.mongo_db_name);
    ensure_indexes(&db).await;

    let mq = RabbitPublisher::new(cfg.rabbitmq_url.clone());
    let _ = mq.is_connected().await;

    let http = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .expect("Failed to build HTTP client");

    let addr = SocketAddr::from(([0, 0, 0, 0], cfg.port));
    let state = Arc::new(AppState {
        config: cfg,
        db,
        mq,
        http,
        party_hub: WatchPartyHub::new(),
    });

    let app = Router::new()
        .route("/api/health", get(routes::health::health_check))
        .route("/api/auth/register", post(routes::auth::register))
        .route("/api/auth/login", post(routes::auth::login))
        .route("/api/auth/me", get(routes::auth::me))
        .route("/api/auth/preferences", patch(routes::auth::update_preferences))
        .route("/api/movies", get(routes::movies::list_movies))
        .route("/api/movies/{slug}", get(routes::movies::get_movie))
        .route("/api/movies/{slug}/episodes", get(routes::movies::list_episodes))
        .route(
            "/api/movies/{slug}/reviews",
            get(routes::reviews::list_reviews).post(routes::reviews::upsert_review),
        )
        .route(
            "/api/media/upload/{slug}",
            post(routes::media::upload_raw_video).layer(DefaultBodyLimit::max(512 * 1024 * 1024)),
        )
        .route("/api/stream/playback/{slug}", get(routes::media::get_playback_urls))
        .route("/api/stream/key/{media_id}", get(routes::media::get_hls_key))
        .route("/api/watch-progress", post(routes::watch_progress::record_progress))
        .route(
            "/api/watch-progress/continue",
            get(routes::watch_progress::continue_watching),
        )
        .route("/api/watchlist", get(routes::watchlist::get_watchlist))
        .route("/api/watchlist/{movie_id}", post(routes::watchlist::add_to_watchlist))
        .route(
            "/api/watchlist/{movie_id}",
            delete(routes::watchlist::remove_from_watchlist),
        )
        .route("/api/news", get(routes::news::list_news))
        .route("/api/activity", get(routes::news::list_activity))
        .route("/api/assistant/stream", post(routes::assistant::stream_assistant))
        .route("/api/import/sources", get(routes::importer::list_sources))
        .route("/api/import/sync", post(routes::importer::sync_catalog))
        .route(
            "/api/import/enrich-trailers",
            post(routes::importer::enrich_trailers),
        )
        .route("/api/discover", get(routes::discover::list_discover))
        .route(
            "/api/discover/{media_type}/{imdb_id}",
            get(routes::discover::get_discover_meta),
        )
        .route("/api/ws/party/{room_id}", get(ws::ws_watch_party))
        .layer(axum_mw::from_fn(middleware::request_id_middleware))
        .layer(CorsLayer::permissive())
        .with_state(state);

    info!("Vesper v3.0 Rust API listening on http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");
    axum::serve(listener, app)
        .await
        .expect("Axum server failed");
}
