use lapin::{
    options::{
        BasicPublishOptions, ExchangeDeclareOptions, QueueBindOptions, QueueDeclareOptions,
    },
    types::{AMQPValue, FieldTable, ShortString},
    BasicProperties, Channel, Connection, ConnectionProperties, ExchangeKind,
};
use serde::Serialize;
use std::sync::Arc;
use tokio::sync::Mutex;
use tracing::{info, warn};

pub const MAIN_EXCHANGE: &str = "shafaq.direct";
pub const DLX_EXCHANGE: &str = "shafaq.dlx";
pub const DLQ_QUEUE: &str = "shafaq.dlq";

pub const TRANSCODE_QUEUE: &str = "shafaq.transcode";
pub const PROGRESS_QUEUE: &str = "shafaq.watch_progress";
pub const EVENTS_QUEUE: &str = "shafaq.events";

pub const RK_TRANSCODE: &str = "media.transcode";
pub const RK_PROGRESS: &str = "playback.progress";
pub const RK_EVENT: &str = "app.event";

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

    async fn declare_topology(ch: &Channel) -> Result<(), lapin::Error> {
        let ex_opts = ExchangeDeclareOptions {
            durable: true,
            ..Default::default()
        };
        ch.exchange_declare(DLX_EXCHANGE, ExchangeKind::Fanout, ex_opts, FieldTable::default())
            .await?;
        ch.exchange_declare(MAIN_EXCHANGE, ExchangeKind::Direct, ex_opts, FieldTable::default())
            .await?;

        let q_opts = QueueDeclareOptions {
            durable: true,
            ..Default::default()
        };
        ch.queue_declare(DLQ_QUEUE, q_opts, FieldTable::default())
            .await?;
        ch.queue_bind(
            DLQ_QUEUE,
            DLX_EXCHANGE,
            "",
            QueueBindOptions::default(),
            FieldTable::default(),
        )
        .await?;

        let mut dlx_args = FieldTable::default();
        dlx_args.insert(
            ShortString::from("x-dead-letter-exchange"),
            AMQPValue::LongString(DLX_EXCHANGE.into()),
        );

        for (queue, rk) in [
            (TRANSCODE_QUEUE, RK_TRANSCODE),
            (PROGRESS_QUEUE, RK_PROGRESS),
            (EVENTS_QUEUE, RK_EVENT),
        ] {
            ch.queue_declare(queue, q_opts, dlx_args.clone()).await?;
            ch.queue_bind(
                queue,
                MAIN_EXCHANGE,
                rk,
                QueueBindOptions::default(),
                FieldTable::default(),
            )
            .await?;
        }

        Ok(())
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
                    if let Err(e) = Self::declare_topology(&ch).await {
                        warn!("Failed declaring RabbitMQ DLX/DLQ topology: {e}");
                        return None;
                    }
                    info!("Connected to RabbitMQ with DLX/DLQ topology ready");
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

    pub async fn publish_json<T: Serialize>(
        &self,
        routing_key: &str,
        payload: &T,
        request_id: &str,
    ) -> bool {
        let Some(ch) = self.ensure_channel().await else {
            warn!(request_id = %request_id, routing_key = %routing_key, "RabbitMQ unavailable");
            return false;
        };

        let Ok(body) = serde_json::to_vec(payload) else {
            return false;
        };

        let mut headers = FieldTable::default();
        headers.insert(
            ShortString::from("x-request-id"),
            AMQPValue::LongString(request_id.into()),
        );

        let props = BasicProperties::default()
            .with_delivery_mode(2)
            .with_content_type("application/json".into())
            .with_headers(headers);

        if let Err(e) = ch
            .basic_publish(
                MAIN_EXCHANGE,
                routing_key,
                BasicPublishOptions::default(),
                &body,
                props,
            )
            .await
        {
            warn!(request_id = %request_id, "RabbitMQ publish failed: {e}");
            let mut guard = self.channel.lock().await;
            *guard = None;
            return false;
        }
        true
    }
}
