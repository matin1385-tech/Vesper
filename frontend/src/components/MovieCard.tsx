import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import type { Movie } from '../types';

interface MovieCardProps {
  movie: Movie;
  removeMode?: boolean;
  onRemove?: (movie: Movie) => void;
}

export const MovieCard: React.FC<MovieCardProps> = ({ movie, removeMode = false, onRemove }) => {
  const { watchlistIds, toggleWatchlist } = useApp();
  const cardRef = useRef<HTMLElement | null>(null);
  const saved = watchlistIds.has(movie.id);

  const handleMove = (e: React.PointerEvent<HTMLElement>) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = cardRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `perspective(700px) rotateY(${px * 18}deg) rotateX(${-py * 18}deg) scale(1.04)`;
  };

  const handleLeave = () => {
    if (cardRef.current) {
      cardRef.current.style.transform = '';
    }
  };

  return (
    <article
      ref={cardRef}
      className="film"
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
    >
      <Link className="poster" to={`/movie/${movie.id}`}>
        {movie.poster_url ? (
          <img className="art" src={movie.poster_url} alt={movie.title} loading="lazy" />
        ) : (
          <span className="p-3">{movie.title}</span>
        )}
        {movie.imdb_rating != null && <span className="score">★ {movie.imdb_rating}</span>}
        <span className="info">
          <b>{movie.title}</b>
          <span>
            <i>{movie.year}</i>
            <i>{movie.genre}</i>
          </span>
          <em>Details</em>
        </span>
      </Link>

      {removeMode ? (
        <button
          type="button"
          className="save remove"
          onClick={() => onRemove?.(movie)}
        >
          Remove
        </button>
      ) : (
        <button
          type="button"
          className={`save${saved ? ' on' : ''}`}
          aria-label={saved ? 'Remove from watchlist' : 'Save to watchlist'}
          onClick={() => toggleWatchlist(movie)}
        >
          {saved ? '✓' : '+'}
        </button>
      )}
    </article>
  );
};
