import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { toThumbUrl } from '../api/client';
import { useToggleWatchlistMutation, useWatchlistQuery } from '../api/queries';
import { usePreferences } from '../context/PreferencesContext';
import type { Movie } from '../types';

interface MovieCardProps {
  movie: Movie;
  removeMode?: boolean;
  partsCount?: number;
}

export const MovieCard: React.FC<MovieCardProps> = ({
  movie,
  removeMode = false,
  partsCount = 1,
}) => {
  const { lowMotion } = usePreferences();
  const { data: watchlist = [] } = useWatchlistQuery();
  const toggleMutation = useToggleWatchlistMutation();
  const cardRef = useRef<HTMLElement | null>(null);

  const saved =
    Boolean(movie.in_watchlist) ||
    watchlist.some((w) => w.slug === movie.slug || w.id === movie.id);

  const handleMove = (e: React.PointerEvent<HTMLElement>) => {
    if (lowMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = cardRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `perspective(700px) rotateY(${px * 16}deg) rotateX(${-py * 16}deg) scale(1.03)`;
  };

  const handleLeave = () => {
    if (cardRef.current) cardRef.current.style.transform = '';
  };

  return (
    <article
      ref={cardRef}
      className="film"
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
    >
      <Link className="poster" to={`/movie/${movie.slug}`}>
        {movie.poster_url ? (
          <img
            className="art"
            src={toThumbUrl(movie.poster_url)}
            alt={movie.title}
            loading="lazy"
            decoding="async"
          />
        ) : (
          <span className="p-3">{movie.title}</span>
        )}
        {movie.rating != null && <span className="score">★ {movie.rating}</span>}
        <span className="info">
          <b>{movie.title}</b>
          <span>
            <i>{movie.release_year}</i>
            <i>
              {partsCount > 1
                ? `${partsCount} Parts`
                : movie.media_type === 'series'
                  ? movie.seasons_count > 1
                    ? `${movie.seasons_count} Seasons`
                    : 'Series'
                  : movie.genres[0] ?? 'Film'}
            </i>
          </span>
          <em>Details</em>
        </span>
      </Link>

      {removeMode ? (
        <button
          type="button"
          className="save remove"
          onClick={() => toggleMutation.mutate({ movie, nextSaved: false })}
        >
          Remove
        </button>
      ) : (
        <button
          type="button"
          className={`save${saved ? ' on' : ''}`}
          aria-label={saved ? 'Remove from watchlist' : 'Save to watchlist'}
          onClick={() => toggleMutation.mutate({ movie, nextSaved: !saved })}
        >
          {saved ? '✓' : '+'}
        </button>
      )}
    </article>
  );
};
