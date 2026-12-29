use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, Query, State,
    },
    response::IntoResponse,
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};
use tokio::sync::{broadcast, RwLock};

use crate::routes::AppState;

struct PartyRoom {
    tx: broadcast::Sender<String>,
    members: Arc<AtomicUsize>,
}

#[derive(Clone, Default)]
pub struct WatchPartyHub {
    rooms: Arc<RwLock<HashMap<String, PartyRoom>>>,
}

impl WatchPartyHub {
    pub fn new() -> Self {
        Self::default()
    }

    async fn join(&self, room_id: &str) -> (broadcast::Sender<String>, Arc<AtomicUsize>) {
        let mut guard = self.rooms.write().await;
        let entry = guard.entry(room_id.to_string()).or_insert_with(|| {
            let (tx, _) = broadcast::channel(128);
            PartyRoom {
                tx,
                members: Arc::new(AtomicUsize::new(0)),
            }
        });
        entry.members.fetch_add(1, Ordering::SeqCst);
        (entry.tx.clone(), entry.members.clone())
    }

    async fn leave(&self, room_id: &str) {
        let mut guard = self.rooms.write().await;
        if let Some(room) = guard.get(room_id) {
            let remaining = room.members.fetch_sub(1, Ordering::SeqCst).saturating_sub(1);
            let _ = room.tx.send(
                json!({ "type": "presence", "room_id": room_id, "members": remaining }).to_string(),
            );
            if remaining == 0 {
                guard.remove(room_id);
            }
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct PartyQuery {
    pub username: Option<String>,
}

pub async fn ws_watch_party(
    State(state): State<Arc<AppState>>,
    Path(room_id): Path<String>,
    Query(query): Query<PartyQuery>,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    let clean_room: String = room_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(40)
        .collect();
    let sender_name = query
        .username
        .filter(|u| !u.trim().is_empty())
        .unwrap_or_else(|| "Guest".into());

    ws.on_upgrade(move |socket| handle_socket(socket, state.party_hub.clone(), clean_room, sender_name))
}

async fn handle_socket(socket: WebSocket, hub: WatchPartyHub, room_id: String, username: String) {
    let (tx, members) = hub.join(&room_id).await;
    let mut rx = tx.subscribe();

    let count = members.load(Ordering::SeqCst);
    let _ = tx.send(
        json!({
            "type": "presence",
            "room_id": room_id,
            "members": count,
            "joined": username,
        })
        .to_string(),
    );

    let (mut ws_tx, mut ws_rx) = socket.split();

    let send_task = tokio::spawn(async move {
        while let Ok(msg) = rx.recv().await {
            if ws_tx.send(Message::Text(msg.into())).await.is_err() {
                break;
            }
        }
    });

    let tx_clone = tx.clone();
    let user_clone = username.clone();
    let recv_task = tokio::spawn(async move {
        while let Some(Ok(Message::Text(text))) = ws_rx.next().await {
            if let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&text) {
                if let Some(obj) = val.as_object_mut() {
                    obj.insert("sender".into(), json!(user_clone));
                }
                let _ = tx_clone.send(val.to_string());
            }
        }
    });

    tokio::select! {
        _ = send_task => {},
        _ = recv_task => {},
    }

    hub.leave(&room_id).await;
}
