import React, { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { api } from '../api';
import { MovieCard } from '../components/MovieCard';
import { useApp } from '../context/AppContext';
import type { Movie } from '../types';

export const WatchlistPage: React.FC = () => {
  const { user, removeFromWatchlist } = useApp();
  const [saved, setSaved] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    api
      .getWatchlist()
      .then((list) => {
        if (active) setSaved(list);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  if (!user) {
    return <Navigate to="/login?next=/watchlist" replace />;
  }

  const handleRemove = async (movie: Movie) => {
    await removeFromWatchlist(movie.id, movie.title);
    setSaved((prev) => prev.filter((m) => m.id !== movie.id));
  };

  return (
    <section>
      <h1 className="h2 mb-4">Your watchlist</h1>
      {loading ? (
        <div className="glass text-center p-5">
          <p className="mb-0">Loading your watchlist…</p>
        </div>
      ) : saved.length > 0 ? (
        <div className="cards">
          {saved.map((movie) => (
            <MovieCard
              key={movie.id}
              movie={movie}
              removeMode
              onRemove={handleRemove}
            />
          ))}
        </div>
      ) : (
        <div className="glass text-center p-5">
          <h3 className="h5">Your watchlist is empty</h3>
          <p>Save a film to watch it later.</p>
          <Link className="btn-x sun" to="/">
            Browse films
          </Link>
        </div>
      )}
    </section>
  );
};
