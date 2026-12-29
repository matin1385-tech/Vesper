use chrono::Utc;
use hmac::{Hmac, Mac};
use reqwest::Client;
use sha2::{Digest, Sha256};

use crate::config::Config;

type HmacSha256 = Hmac<Sha256>;

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC can take key of any size");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

/// Uploads bytes directly to MinIO using native AWS Signature Version 4 (path-style PUT).
pub async fn put_object(
    http: &Client,
    cfg: &Config,
    object_key: &str,
    content_type: &str,
    bytes: Vec<u8>,
) -> Result<(), String> {
    let clean_key = object_key.trim_start_matches('/');
    let endpoint = cfg.minio_endpoint.trim_end_matches('/');
    let host = endpoint
        .trim_start_matches("http://")
        .trim_start_matches("https://");
    let canonical_uri = format!("/{}/{}", cfg.minio_bucket, clean_key);
    let url = format!("{}{}", endpoint, canonical_uri);

    let now = Utc::now();
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = now.format("%Y%m%d").to_string();
    let region = "us-east-1";
    let service = "s3";

    let payload_hash = sha256_hex(&bytes);
    let canonical_headers = format!(
        "host:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n"
    );
    let signed_headers = "host;x-amz-content-sha256;x-amz-date";
    let canonical_request = format!(
        "PUT\n{canonical_uri}\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    );

    let credential_scope = format!("{date_stamp}/{region}/{service}/aws4_request");
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let k_date = hmac_sha256(
        format!("AWS4{}", cfg.minio_secret_key).as_bytes(),
        date_stamp.as_bytes(),
    );
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, service.as_bytes());
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={}/{}, SignedHeaders={}, Signature={}",
        cfg.minio_access_key, credential_scope, signed_headers, signature
    );

    let resp = http
        .put(&url)
        .header("Host", host)
        .header("Content-Type", content_type)
        .header("x-amz-date", &amz_date)
        .header("x-amz-content-sha256", &payload_hash)
        .header("Authorization", authorization)
        .body(bytes)
        .send()
        .await
        .map_err(|e| format!("MinIO PUT request failed: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("MinIO returned {status}: {text}"));
    }

    Ok(())
}

pub async fn check_minio_health(http: &Client, cfg: &Config) -> bool {
    let url = format!("{}/minio/health/live", cfg.minio_endpoint.trim_end_matches('/'));
    http.get(url)
        .send()
        .await
        .map(|r| r.status().is_success())
        .unwrap_or(false)
}
