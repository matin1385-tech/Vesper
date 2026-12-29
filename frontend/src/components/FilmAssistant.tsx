import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useApp } from '../context/AppContext';
import type { RecommendMovie } from '../types';

interface ChatEntry {
  id: number;
  me: boolean;
  text: string;
  movies?: RecommendMovie[];
}

export const FilmAssistant: React.FC = () => {
  const { chatOpen, setChatOpen } = useApp();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatEntry[]>([
    {
      id: 1,
      me: false,
      text: 'Tell me what you feel like watching: a mood, a genre, a director, or write in Persian!',
    },
  ]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (chatOpen) {
      inputRef.current?.focus();
    }
  }, [chatOpen]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [messages, chatOpen]);

  if (!chatOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const query = input.trim();
    if (!query || busy) return;

    const userMsg: ChatEntry = { id: Date.now(), me: true, text: query };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setBusy(true);

    try {
      const res = await api.recommend(query);
      setMessages((prev) => [
        ...prev,
        { id: Date.now() + 1, me: false, text: res.reply, movies: res.movies },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          me: false,
          text: 'Assistant is momentarily unavailable. Try again in a second.',
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="chat glass" aria-label="Film assistant">
      <div className="d-flex justify-content-between align-items-center">
        <b>Film assistant</b>
        <button
          type="button"
          className="btn-close"
          aria-label="Close"
          onClick={() => setChatOpen(false)}
        />
      </div>

      <div className="log" ref={logRef} aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={`msg${m.me ? ' me' : ''}`} dir="auto">
            <div>{m.text}</div>
            {m.movies && m.movies.length > 0 && (
              <div className="mt-1">
                {m.movies.map((mv) => (
                  <Link
                    key={mv.id}
                    to={`/movie/${mv.id}`}
                    onClick={() => setChatOpen(false)}
                  >
                    <div className="poster">
                      {mv.poster_url && <img className="art" src={mv.poster_url} alt={mv.title} />}
                    </div>
                    <div>
                      <div>{mv.title}</div>
                      <div className="small" style={{ opacity: 0.72, fontWeight: 600 }}>
                        {mv.year} · {mv.genre}
                        {mv.imdb_rating != null ? ` · ★ ${mv.imdb_rating}` : ''}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="d-flex gap-2">
        <input
          ref={inputRef}
          className="form-control"
          placeholder="I want something dark and mind-bending"
          aria-label="Describe what you want"
          autoComplete="off"
          dir="auto"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="btn-x sun" disabled={busy}>
          {busy ? '…' : 'Send'}
        </button>
      </form>
    </aside>
  );
};
