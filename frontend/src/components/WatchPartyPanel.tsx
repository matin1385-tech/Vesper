import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import type { PlayerSyncEvent } from './HlsPlayer';

interface PartyMessage {
  id: number;
  sender: string;
  text: string;
  system?: boolean;
}

interface WatchPartyPanelProps {
  slug: string;
  outgoingAction: PlayerSyncEvent | null;
  onRemoteSync: (ev: PlayerSyncEvent) => void;
}

export const WatchPartyPanel: React.FC<WatchPartyPanelProps> = ({
  slug,
  outgoingAction,
  onRemoteSync,
}) => {
  const { user } = useAuth();
  const [roomInput, setRoomInput] = useState(`${slug.slice(0, 12)}-room`);
  const [connectedRoom, setConnectedRoom] = useState<string | null>(null);
  const [members, setMembers] = useState(0);
  const [chatText, setChatText] = useState('');
  const [messages, setMessages] = useState<PartyMessage[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const myName = user?.username ?? 'Guest';

  useEffect(() => {
    return () => {
      wsRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (!outgoingAction || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(
      JSON.stringify({
        type: 'sync',
        action: outgoingAction.action,
        position: outgoingAction.position,
      })
    );
  }, [outgoingAction]);

  const joinRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = roomInput.trim();
    if (!clean) return;
    wsRef.current?.close();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/api/ws/party/${encodeURIComponent(clean)}?username=${encodeURIComponent(myName)}`;
    const ws = new WebSocket(url);

    ws.onopen = () => {
      setConnectedRoom(clean);
      setMessages([{ id: Date.now(), sender: 'System', text: `Connected to Watch Party "${clean}"`, system: true }]);
    };

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === 'presence') {
          setMembers(data.members ?? 1);
          if (data.joined) {
            setMessages((prev) => [
              ...prev,
              { id: Date.now() + Math.random(), sender: 'System', text: `${data.joined} joined`, system: true },
            ]);
          }
        } else if (data.type === 'sync' && data.sender !== myName) {
          onRemoteSync({ action: data.action, position: Number(data.position || 0) });
          setMessages((prev) => [
            ...prev,
            {
              id: Date.now() + Math.random(),
              sender: 'System',
              text: `${data.sender} triggered ${data.action}`,
              system: true,
            },
          ]);
        } else if (data.type === 'chat') {
          setMessages((prev) => [
            ...prev,
            { id: Date.now() + Math.random(), sender: data.sender || 'Member', text: data.text },
          ]);
        }
      } catch {
        // ignore invalid payload
      }
    };

    ws.onclose = () => {
      setConnectedRoom(null);
      setMembers(0);
    };

    wsRef.current = ws;
  };

  const leaveRoom = () => {
    wsRef.current?.close();
    wsRef.current = null;
    setConnectedRoom(null);
  };

  const sendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const txt = chatText.trim();
    if (!txt || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: 'chat', text: txt }));
    setChatText('');
  };

  return (
    <div className="glass p-3 party-box">
      <div className="d-flex justify-content-between align-items-center">
        <h2 className="h6 m-0">Watch Party (Live Sync)</h2>
        {connectedRoom && <span className="chip score">{members} online</span>}
      </div>

      {!connectedRoom ? (
        <form onSubmit={joinRoom} className="d-flex gap-2">
          <input
            className="form-control"
            value={roomInput}
            onChange={(e) => setRoomInput(e.target.value)}
            placeholder="Room code"
            aria-label="Watch party room code"
          />
          <button type="submit" className="btn-x sun">
            Join
          </button>
        </form>
      ) : (
        <>
          <div className="d-flex justify-content-between align-items-center small">
            <span style={{ opacity: 0.8 }}>Room: <strong>{connectedRoom}</strong></span>
            <button type="button" className="btn-x btn-sm-x" onClick={leaveRoom}>
              Leave
            </button>
          </div>
          <div className="log" style={{ maxHeight: 240 }}>
            {messages.map((m) => (
              <div
                key={m.id}
                className={`msg${m.sender === myName ? ' me' : ''}`}
                style={m.system ? { opacity: 0.72, fontSize: '0.8rem' } : undefined}
              >
                {!m.system && <strong className="me-1">{m.sender}:</strong>}
                {m.text}
              </div>
            ))}
          </div>
          <form onSubmit={sendChat} className="d-flex gap-2">
            <input
              className="form-control"
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
              placeholder="Say something to the room…"
            />
            <button type="submit" className="btn-x sea">
              Send
            </button>
          </form>
        </>
      )}
    </div>
  );
};
