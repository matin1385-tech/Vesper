use std::env;

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub mongo_uri: String,
    pub mongo_db_name: String,
    pub rabbitmq_url: String,
    pub minio_endpoint: String,
    pub minio_bucket: String,
    pub minio_access_key: String,
    pub minio_secret_key: String,
    pub minio_public_base_url: String,
    pub jwt_secret: String,
    pub recommender_url: String,
}

impl Config {
    pub fn from_env() -> Self {
        let minio_bucket = env::var("MINIO_BUCKET_NAME").unwrap_or_else(|_| "shafaq-media".into());
        let minio_public_base_url = env::var("MINIO_PUBLIC_BASE_URL")
            .unwrap_or_else(|_| format!("http://localhost:9004/{minio_bucket}"));

        Self {
            port: env::var("PORT")
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(8080),
            mongo_uri: env::var("MONGO_URI")
                .unwrap_or_else(|_| "mongodb://mongodb:27017".into()),
            mongo_db_name: env::var("MONGO_DB_NAME").unwrap_or_else(|_| "shafaq".into()),
            rabbitmq_url: env::var("RABBITMQ_URL")
                .unwrap_or_else(|_| "amqp://shafaq:shafaq@rabbitmq:5672/%2f".into()),
            minio_endpoint: env::var("MINIO_ENDPOINT_URL")
                .unwrap_or_else(|_| "http://minio:9000".into()),
            minio_bucket,
            minio_access_key: env::var("MINIO_ROOT_USER").unwrap_or_else(|_| "minioadmin".into()),
            minio_secret_key: env::var("MINIO_ROOT_PASSWORD")
                .unwrap_or_else(|_| "minioadmin".into()),
            minio_public_base_url: minio_public_base_url.trim_end_matches('/').to_string(),
            jwt_secret: env::var("JWT_SECRET")
                .unwrap_or_else(|_| "shafaq-dev-secret-change-in-production".into()),
            recommender_url: env::var("RECOMMENDER_URL")
                .unwrap_or_else(|_| "http://worker-python:8090".into())
                .trim_end_matches('/')
                .to_string(),
        }
    }

    pub fn poster_url(&self, poster_key: &Option<String>) -> Option<String> {
        poster_key.as_ref().and_then(|key| {
            let trimmed = key.trim().trim_start_matches('/');
            if trimmed.is_empty() {
                None
            } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
                Some(trimmed.to_string())
            } else {
                Some(format!("{}/{}", self.minio_public_base_url, trimmed))
            }
        })
    }
}
