use lapin::{
    options::{BasicPublishOptions, QueueDeclareOptions},
    types::FieldTable,
    BasicProperties, Channel, Connection, ConnectionProperties,
};
use serde::Serialize;
use std::sync::Arc;
use tokio::sync::Mutex;
use tracing::{info, warn};

pub const EVENTS_QUEUE: &str = "shafaq.events";

#[derive(Debug, Serialize)]
pub struct AppEvent {
    pub event_type: String,
    pub username: String,
    pub movie_id: Option<String>,
    pub movie_title: String,
    pub poster_key: Option<String>,
    pub details: String,
}

#[derive(Clone)]
pub struct RabbitPublisher {
    url: String,
    channel: Arc<Mutex<Option<Channel>>>,
}

impl RabbitPublisher {
    pub fn new(url: String) -> Self {
        Self {
            url,
            channel: Arc::new(Mutex::new(None)),
        }
    }

    async fn ensure_channel(&self) -> Option<Channel> {
        let mut guard = self.channel.lock().await;
        if let Some(ch) = guard.as_ref() {
            if ch.status().connected() {
                return Some(ch.clone());
            }
        }

        match Connection::connect(&self.url, ConnectionProperties::default()).await {
            Ok(conn) => match conn.create_channel().await {
                Ok(ch) => {
                    let _ = ch
                        .queue_declare(
                            EVENTS_QUEUE,
                            QueueDeclareOptions {
                                durable: true,
                                ..Default::default()
                            },
                            FieldTable::default(),
                        )
                        .await;
                    info!("Connected to RabbitMQ queue '{EVENTS_QUEUE}'");
                    *guard = Some(ch.clone());
                    Some(ch)
                }
                Err(e) => {
                    warn!("RabbitMQ channel creation failed: {e}");
                    None
                }
            },
            Err(e) => {
                warn!("RabbitMQ connection failed: {e}");
                None
            }
        }
    }

    pub async fn is_connected(&self) -> bool {
        self.ensure_channel().await.is_some()
    }

    pub async fn publish(&self, event: AppEvent) {
        let Some(ch) = self.ensure_channel().await else {
            warn!("Skipping RabbitMQ publish for {} (broker unavailable)", event.event_type);
            return;
        };

        let Ok(payload) = serde_json::to_vec(&event) else {
            return;
        };

        if let Err(e) = ch
            .basic_publish(
                "",
                EVENTS_QUEUE,
                BasicPublishOptions::default(),
                &payload,
                BasicProperties::default()
                    .with_delivery_mode(2)
                    .with_content_type("application/json".into()),
            )
            .await
        {
            warn!("RabbitMQ publish failed: {e}");
            let mut guard = self.channel.lock().await;
            *guard = None;
        }
    }
}
