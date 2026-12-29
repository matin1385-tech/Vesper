use std::env;

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub mongo_uri: String,
    pub mongo_db_name: String,
    pub rabbitmq_url: String,
    pub minio_endpoint: String,
    pub minio_public_endpoint: String,
    pub minio_bucket: String,
    pub minio_access_key: String,
    pub minio_secret_key: String,
    pub minio_presign_ttl_secs: u64,
    pub jwt_secret: String,
    pub worker_url: String,
}

impl Config {
    pub fn from_env() -> Self {
        let minio_bucket = env::var("MINIO_BUCKET_NAME").unwrap_or_else(|_| "vesper-media".into());
        let minio_public_endpoint = env::var("MINIO_PUBLIC_ENDPOINT")
            .unwrap_or_else(|_| "http://localhost:9004".into())
            .trim_end_matches('/')
            .to_string();

        Self {
            port: env::var("PORT")
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(8080),
            mongo_uri: env::var("MONGO_URI").unwrap_or_else(|_| "mongodb://mongodb:27017".into()),
            mongo_db_name: env::var("MONGO_DB_NAME").unwrap_or_else(|_| "vesper_v3".into()),
            rabbitmq_url: env::var("RABBITMQ_URL")
                .unwrap_or_else(|_| "amqp://vesper:vesper@rabbitmq:5672/%2f".into()),
            minio_endpoint: env::var("MINIO_ENDPOINT_URL")
                .unwrap_or_else(|_| "http://minio:9000".into())
                .trim_end_matches('/')
                .to_string(),
            minio_public_endpoint,
            minio_bucket,
            minio_access_key: env::var("MINIO_ROOT_USER").unwrap_or_else(|_| "minioadmin".into()),
            minio_secret_key: env::var("MINIO_ROOT_PASSWORD")
                .unwrap_or_else(|_| "minioadmin".into()),
            minio_presign_ttl_secs: env::var("MINIO_PRESIGN_TTL_SECS")
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(900),
            jwt_secret: env::var("JWT_SECRET")
                .unwrap_or_else(|_| "vesper-v3-super-secret-change-in-production".into()),
            worker_url: env::var("WORKER_URL")
                .unwrap_or_else(|_| "http://worker-python:8090".into())
                .trim_end_matches('/')
                .to_string(),
        }
    }

    pub fn public_asset_url(&self, key: &Option<String>) -> Option<String> {
        key.as_ref().and_then(|k| {
            let trimmed = k.trim().trim_start_matches('/');
            if trimmed.is_empty() {
                None
            } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
                Some(trimmed.to_string())
            } else {
                Some(format!(
                    "{}/{}/{}",
                    self.minio_public_endpoint, self.minio_bucket, trimmed
                ))
            }
        })
    }
}
