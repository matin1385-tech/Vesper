import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { TrailerModal } from '../components/TrailerModal';
import { useApp } from '../context/AppContext';
import type { Movie } from '../types';

export const MovieDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { user, movies, watchlistIds, toggleWatchlist } = useApp();
  const [movie, setMovie] = useState<Movie | null>(() => movies.find((m) => m.id === id) ?? null);
  const [notFound, setNotFound] = useState(false);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const posterCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!id) return;
    let active = true;
    setNotFound(false);
    api
      .getMovie(id)
      .then((data) => {
        if (active) setMovie(data);
      })
      .catch(() => {
        if (active) setNotFound(true);
      });
    return () => {
      active = false;
    };
  }, [id]);

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = posterCardRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `perspective(700px) rotateY(${px * 18}deg) rotateX(${-py * 18}deg) scale(1.04)`;
  };

  const handleLeave = () => {
    if (posterCardRef.current) posterCardRef.current.style.transform = '';
  };

  if (notFound) {
    return (
      <div className="glass text-center p-5">
        <h1 className="h3 mb-3">Film not found</h1>
        <Link className="btn-x sun" to="/">
          Back to catalog
        </Link>
      </div>
    );
  }

  if (!movie) {
    return (
      <div className="glass text-center p-5">
        <p className="mb-0">Loading film details…</p>
      </div>
    );
  }

  const saved = watchlistIds.has(movie.id);

  return (
    <section id="movie">
      <div className="row g-4">
        <div className="col-md-4">
          <div
            ref={posterCardRef}
            className="glass film"
            onPointerMove={handleMove}
            onPointerLeave={handleLeave}
          >
            <div className="poster">
              {movie.poster_url ? (
                <img className="art" src={movie.poster_url} alt={movie.title} />
              ) : (
                <span>{movie.title}</span>
              )}
            </div>
          </div>
        </div>

        <div className="col-md-8">
          <div className="glass p-4 p-lg-5 h-100">
            <h1>{movie.title}</h1>
            <p className="d-flex flex-wrap gap-2">
              <span className="chip score">
                IMDb {movie.imdb_rating != null ? `${movie.imdb_rating}/10` : 'N/A'}
              </span>
              <span className="chip">{movie.year}</span>
              <span className="chip">{movie.genre}</span>
            </p>
            <p className="lead">{movie.description}</p>

            <h2 className="h6 mt-4">Actors</h2>
            <p>{movie.actors.length > 0 ? movie.actors.join(', ') : 'N/A'}</p>

            <h2 className="h6">Directors</h2>
            <p>{movie.directors.length > 0 ? movie.directors.join(', ') : 'N/A'}</p>

            <div className="d-flex flex-wrap gap-3 mt-4">
              <Link className="btn-x sun" to={`/movie/${movie.id}/watch`}>
                Watch now
              </Link>
              {movie.trailer_url && (
                <button
                  type="button"
                  className="btn-x sea"
                  onClick={() => setTrailerOpen(true)}
                >
                  ▶ Play Trailer
                </button>
              )}
              {user ? (
                <button
                  type="button"
                  className={`btn-x ${saved ? '' : 'sea'}`}
                  onClick={() => toggleWatchlist(movie)}
                >
                  {saved ? 'Remove from Watchlist' : 'Add to Watchlist'}
                </button>
              ) : (
                <Link className="btn-x" to={`/login?next=/movie/${movie.id}`}>
                  Login to add to watchlist
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>

      <TrailerModal
        open={trailerOpen}
        title={movie.title}
        trailerUrl={movie.trailer_url}
        onClose={() => setTrailerOpen(false)}
      />
    </section>
  );
};
