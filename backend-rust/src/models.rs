use mongodb::bson::{oid::ObjectId, DateTime as BsonDateTime};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MovieDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    pub title: String,
    pub description: String,
    pub year: i32,
    pub genre: String,
    #[serde(default)]
    pub poster_key: Option<String>,
    #[serde(default)]
    pub trailer_url: Option<String>,
    #[serde(default)]
    pub video_url: Option<String>,
    #[serde(default)]
    pub imdb_rating: Option<f64>,
    #[serde(default)]
    pub actors: Vec<String>,
    #[serde(default)]
    pub directors: Vec<String>,
    #[serde(default)]
    pub featured: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct MovieResponse {
    pub id: String,
    pub title: String,
    pub description: String,
    pub year: i32,
    pub genre: String,
    pub poster_url: Option<String>,
    pub trailer_url: Option<String>,
    pub video_url: Option<String>,
    pub imdb_rating: Option<f64>,
    pub actors: Vec<String>,
    pub directors: Vec<String>,
    pub featured: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub in_watchlist: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewsDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    pub title: String,
    pub date_label: String,
    pub category: String,
    #[serde(default)]
    pub movie_id: Option<ObjectId>,
    #[serde(default)]
    pub movie_title: Option<String>,
    #[serde(default)]
    pub poster_key: Option<String>,
    #[serde(default)]
    pub paragraphs: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NewsResponse {
    pub id: String,
    pub title: String,
    pub date_label: String,
    pub category: String,
    pub movie_id: Option<String>,
    pub movie_title: Option<String>,
    pub poster_url: Option<String>,
    pub paragraphs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    pub username: String,
    pub email: String,
    pub password_hash: String,
    pub created_at: BsonDateTime,
}

#[derive(Debug, Clone, Serialize)]
pub struct UserResponse {
    pub id: String,
    pub username: String,
    pub email: String,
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
pub struct ActivityLogDoc {
    #[serde(rename = "_id", skip_serializing_if = "Option::is_none")]
    pub id: Option<ObjectId>,
    pub event_type: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub movie_title: String,
    #[serde(default)]
    pub details: String,
    pub created_at: BsonDateTime,
}

#[derive(Debug, Clone, Serialize)]
pub struct ActivityLogResponse {
    pub id: String,
    pub event_type: String,
    pub username: String,
    pub movie_title: String,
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
pub struct RecommendRequest {
    pub query: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct RecommendItem {
    pub id: String,
    pub title: String,
    pub year: i32,
    pub genre: String,
    pub imdb_rating: Option<f64>,
    pub poster_url: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct RecommendResponse {
    pub reply: String,
    pub movies: Vec<RecommendItem>,
}
