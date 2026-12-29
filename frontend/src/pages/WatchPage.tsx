import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, toYouTubeEmbedUrl } from '../api';
import { MovieCard } from '../components/MovieCard';
import { useApp } from '../context/AppContext';
import type { Movie } from '../types';

export const WatchPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { movies } = useApp();
  const [movie, setMovie] = useState<Movie | null>(() => movies.find((m) => m.id === id) ?? null);

  useEffect(() => {
    if (!id) return;
    let active = true;
    api
      .getMovie(id)
      .then((m) => {
        if (active) setMovie(m);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [id]);

  const watchNext = useMemo(() => {
    if (!movie) return movies.slice(0, 4);
    const sameGenre = movies.filter((m) => m.id !== movie.id && m.genre === movie.genre);
    const others = movies.filter((m) => m.id !== movie.id && m.genre !== movie.genre);
    return [...sameGenre, ...others].slice(0, 4);
  }, [movies, movie]);

  if (!movie) {
    return (
      <div className="glass text-center p-5">
        <p className="mb-0">Loading screening…</p>
      </div>
    );
  }

  const embedUrl = toYouTubeEmbedUrl(movie.trailer_url, false);

  return (
    <section>
      <div className="glass p-3 p-md-4">
        <div className="ratio ratio-16x9 screen">
          {movie.video_url ? (
            <video src={movie.video_url} controls playsInline poster={movie.poster_url ?? undefined} />
          ) : embedUrl ? (
            <iframe
              src={embedUrl}
              title={movie.title}
              allow="autoplay; encrypted-media; fullscreen"
              allowFullScreen
            />
          ) : (
            <div className="d-flex align-items-center justify-content-center h-100">
              <p className="mb-0">No stream or trailer attached for this title yet.</p>
            </div>
          )}
        </div>
        <div className="d-flex justify-content-between align-items-center flex-wrap gap-3 mt-3">
          <div>
            <h1 className="h3 m-0">{movie.title}</h1>
            <small style={{ opacity: 0.75 }}>
              {movie.year} · {movie.genre}
              {movie.imdb_rating != null ? ` · IMDb ${movie.imdb_rating}/10` : ''}
            </small>
          </div>
          <Link className="btn-x sea" to={`/movie/${movie.id}`}>
            Back to details
          </Link>
        </div>
      </div>

      <h2 className="h4 mt-4 mb-3">Watch next</h2>
      <div className="cards">
        {watchNext.map((m) => (
          <MovieCard key={m.id} movie={m} />
        ))}
      </div>
    </section>
  );
};
