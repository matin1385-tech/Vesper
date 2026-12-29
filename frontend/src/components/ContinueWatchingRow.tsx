import React from 'react';
import { Link } from 'react-router-dom';
import { useContinueWatchingQuery } from '../api/queries';

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const ContinueWatchingRow: React.FC = () => {
  const { data: items = [] } = useContinueWatchingQuery();
  if (items.length === 0) return null;

  return (
    <section className="mb-5">
      <h2 className="h4 mb-3">Continue Watching</h2>
      <div className="cw-row">
        {items.map((item) => {
          const epQs = item.episode ? `?ep=${item.episode.id}&t=${Math.floor(item.position_sec)}` : `?t=${Math.floor(item.position_sec)}`;
          return (
            <Link
              key={`${item.movie.id}-${item.episode?.id ?? 'movie'}`}
              to={`/watch/${item.movie.slug}${epQs}`}
              className="cw-card glass"
            >
              <div className="poster cw-thumb">
                {item.movie.poster_url && (
                  <img className="art" src={item.movie.poster_url} alt={item.movie.title} loading="lazy" />
                )}
              </div>
              <div className="flex-grow-1 overflow-hidden">
                <div className="fw-bold text-truncate">{item.movie.title}</div>
                <div className="small" style={{ opacity: 0.78 }}>
                  {item.episode
                    ? `S${item.episode.season_number} · E${item.episode.episode_number} — ${item.episode.title}`
                    : `${item.movie.release_year} · ${item.movie.genres[0] ?? ''}`}
                </div>
                <div className="small mt-1" style={{ color: 'var(--sun)' }}>
                  Resume at {formatTime(item.position_sec)} ({Math.round(item.percent)}%)
                </div>
                <div className="cw-bar">
                  <span style={{ width: `${Math.min(100, Math.max(3, item.percent))}%` }} />
                </div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
};
