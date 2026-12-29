use mongodb::bson::{oid::ObjectId, DateTime as BsonDateTime};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UserPreferences {
    #[serde(default)]
    pub low_motion: bool,
    #[serde(default = "default_lang")]
    pub lang: String,
}

fn default_lang() -> String {
    "en".into()
}

fn default_role() -> String {
    "member".into()
}

fn default_media_type() -> String {
    "movie".into()
}

fn default_media_status() -> String {
    "pending".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovieDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    pub slug: String,
    pub title: String,
    #[serde(default = "default_media_type")]
    pub media_type: String,
    pub description: String,
    pub release_year: i32,
    #[serde(default)]
    pub genres: Vec<String>,
    #[serde(default)]
    pub rating: Option<f64>,
    #[serde(default)]
    pub duration_sec: Option<i32>,
    #[serde(default)]
    pub poster_key: Option<String>,
    #[serde(default)]
    pub backdrop_key: Option<String>,
    #[serde(default)]
    pub trailer_url: Option<String>,
    #[serde(default)]
    pub raw_video_key: Option<String>,
    #[serde(default)]
    pub hls_master_key: Option<String>,
    #[serde(default)]
    pub hls_key_hex: Option<String>,
    #[serde(default)]
    pub preview_clip_key: Option<String>,
    #[serde(default = "default_media_status")]
    pub media_status: String,
    #[serde(default)]
    pub transcode_job_id: Option<String>,
    #[serde(default)]
    pub actors: Vec<String>,
    #[serde(default)]
    pub directors: Vec<String>,
    #[serde(default)]
    pub seasons_count: i32,
    #[serde(default)]
    pub featured: bool,
    #[serde(default)]
    pub created_at: Option<BsonDateTime>,
    #[serde(default)]
    pub updated_at: Option<BsonDateTime>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MovieResponse {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub media_type: String,
    pub description: String,
    pub release_year: i32,
    pub genres: Vec<String>,
    pub rating: Option<f64>,
    pub duration_sec: Option<i32>,
    pub poster_url: Option<String>,
    pub backdrop_url: Option<String>,
    pub trailer_url: Option<String>,
    pub preview_clip_url: Option<String>,
    pub media_status: String,
    pub has_hls: bool,
    pub actors: Vec<String>,
    pub directors: Vec<String>,
    pub seasons_count: i32,
    pub featured: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub in_watchlist: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub episodes: Option<Vec<EpisodeResponse>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpisodeDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    pub movie_id: ObjectId,
    pub season_number: i32,
    pub episode_number: i32,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub duration_sec: i32,
    #[serde(default)]
    pub still_key: Option<String>,
    #[serde(default)]
    pub raw_video_key: Option<String>,
    #[serde(default)]
    pub hls_master_key: Option<String>,
    #[serde(default)]
    pub hls_key_hex: Option<String>,
    #[serde(default)]
    pub preview_clip_key: Option<String>,
    #[serde(default = "default_media_status")]
    pub media_status: String,
    #[serde(default)]
    pub transcode_job_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EpisodeResponse {
    pub id: String,
    pub movie_id: String,
    pub season_number: i32,
    pub episode_number: i32,
    pub title: String,
    pub description: String,
    pub duration_sec: i32,
    pub still_url: Option<String>,
    pub preview_clip_url: Option<String>,
    pub media_status: String,
    pub has_hls: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    pub username: String,
    pub email: String,
    pub password_hash: String,
    #[serde(default = "default_role")]
    pub role: String,
    #[serde(default)]
    pub preferences: UserPreferences,
    pub created_at: BsonDateTime,
}

#[derive(Debug, Clone, Serialize)]
pub struct UserResponse {
    pub id: String,
    pub username: String,
    pub email: String,
    pub role: String,
    pub preferences: UserPreferences,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WatchlistDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    pub user_id: ObjectId,
    pub movie_id: ObjectId,
    pub created_at: BsonDateTime,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WatchProgressDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    pub user_id: ObjectId,
    pub movie_id: ObjectId,
    #[serde(default)]
    pub episode_id: Option<ObjectId>,
    pub position_sec: f64,
    pub duration_sec: f64,
    pub percent: f64,
    #[serde(default)]
    pub completed: bool,
    pub updated_at: BsonDateTime,
}

#[derive(Debug, Clone, Serialize)]
pub struct ContinueWatchingItem {
    pub movie: MovieResponse,
    pub episode: Option<EpisodeResponse>,
    pub position_sec: f64,
    pub duration_sec: f64,
    pub percent: f64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReviewDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    pub user_id: ObjectId,
    pub username: String,
    pub movie_id: ObjectId,
    pub rating: i32,
    pub body: String,
    pub created_at: BsonDateTime,
    pub updated_at: BsonDateTime,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReviewResponse {
    pub id: String,
    pub username: String,
    pub rating: i32,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewsDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    pub slug: String,
    pub title: String,
    pub date_label: String,
    pub category: String,
    #[serde(default)]
    pub movie_id: Option<ObjectId>,
    #[serde(default)]
    pub movie_slug: Option<String>,
    #[serde(default)]
    pub poster_key: Option<String>,
    #[serde(default)]
    pub paragraphs: Vec<String>,
    #[serde(default)]
    pub published_at: Option<BsonDateTime>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NewsResponse {
    pub id: String,
    pub slug: String,
    pub title: String,
    pub date_label: String,
    pub category: String,
    pub movie_id: Option<String>,
    pub movie_slug: Option<String>,
    pub poster_url: Option<String>,
    pub paragraphs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityLogDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    #[serde(default)]
    pub request_id: String,
    pub event_type: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub movie_id: Option<String>,
    #[serde(default)]
    pub details: String,
    pub created_at: BsonDateTime,
}

#[derive(Debug, Clone, Serialize)]
pub struct ActivityLogResponse {
    pub id: String,
    pub request_id: String,
    pub event_type: String,
    pub username: String,
    pub movie_id: Option<String>,
    pub details: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize)]
pub struct RegisterRequest {
    pub username: String,
    pub email: String,
    pub password: String,
    pub password_confirm: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct AuthResponse {
    pub token: String,
    pub user: UserResponse,
}

#[derive(Debug, Deserialize)]
pub struct UpdatePreferencesRequest {
    pub low_motion: Option<bool>,
    pub lang: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct WatchProgressRequest {
    pub movie_id: String,
    pub episode_id: Option<String>,
    pub position_sec: f64,
    pub duration_sec: f64,
}

#[derive(Debug, Deserialize)]
pub struct CreateReviewRequest {
    pub rating: i32,
    pub body: String,
}

#[derive(Debug, Deserialize)]
pub struct AssistantRequest {
    pub query: String,
}
