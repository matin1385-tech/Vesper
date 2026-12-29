import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { streamAssistant } from '../api/client';
import { usePreferences } from '../context/PreferencesContext';
import type { AssistantMovie } from '../types';

interface ChatEntry {
  id: number;
  me: boolean;
  text: string;
  movies?: AssistantMovie[];
}

const QUICK_PROMPTS = [
  'Mind-bending sci-fi for tonight',
  'Dark crime thriller with twists',
  'Binge-worthy series',
  'یه فیلم علمی‌تخیلی و فضایی',
];

export const FilmAssistant: React.FC = () => {
  const { chatOpen, setChatOpen } = usePreferences();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatEntry[]>([
    {
      id: 1,
      me: false,
      text: 'Tell me what you feel like watching tonight — pick a quick mood below or type in English / Persian.',
    },
  ]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (chatOpen) inputRef.current?.focus();
  }, [chatOpen]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [messages, chatOpen]);

  if (!chatOpen) return null;

  const sendPrompt = async (raw: string) => {
    const query = raw.trim();
    if (!query || busy) return;

    const userId = Date.now();
    const botId = userId + 1;
    setMessages((prev) => [
      ...prev,
      { id: userId, me: true, text: query },
      { id: botId, me: false, text: '' },
    ]);
    setInput('');
    setBusy(true);

    try {
      await streamAssistant(query, {
        onToken: (token) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, text: m.text + token } : m))
          );
        },
        onMovies: (movies) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === botId ? { ...m, movies } : m))
          );
        },
      });
    } catch {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === botId
            ? { ...m, text: 'Assistant is temporarily unavailable. Please try again.' }
            : m
        )
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="chat glass" aria-label="Film assistant">
      <div className="d-flex justify-content-between align-items-center">
        <b>Film assistant · Streaming AI</b>
        <button
          type="button"
          className="btn-close"
          aria-label="Close"
          onClick={() => setChatOpen(false)}
        />
      </div>

      {messages.length <= 1 && (
        <div className="prompt-chips">
          {QUICK_PROMPTS.map((chip) => (
            <button
              key={chip}
              type="button"
              className="chip chip-btn"
              dir="auto"
              onClick={() => sendPrompt(chip)}
            >
              {chip}
            </button>
          ))}
        </div>
      )}

      <div className="log" ref={logRef} aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={`msg${m.me ? ' me' : ''}`} dir="auto">
            <div>{m.text || (busy && !m.me ? '…' : '')}</div>
            {m.movies && m.movies.length > 0 && (
              <div className="mt-1">
                {m.movies.map((mv) => (
                  <Link
                    key={mv.id}
                    to={`/movie/${mv.slug}`}
                    onClick={() => setChatOpen(false)}
                  >
                    <div className="poster">
                      {mv.poster_url && <img className="art" src={mv.poster_url} alt={mv.title} />}
                    </div>
                    <div>
                      <div>{mv.title}</div>
                      <div className="small" style={{ opacity: 0.78, fontWeight: 600 }}>
                        {mv.release_year} · {mv.media_type === 'series' ? 'Series' : mv.genres[0]}
                        {mv.rating != null ? ` · ★ ${mv.rating}` : ''}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt(input);
        }}
        className="d-flex gap-2"
      >
        <input
          ref={inputRef}
          className="form-control"
          placeholder="Ask for a mood, genre, or series…"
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
