import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useWatchlistQuery } from '../api/queries';
import { MovieCard } from '../components/MovieCard';
import { useAuth } from '../context/AuthContext';

export const WatchlistPage: React.FC = () => {
  const { user, authReady } = useAuth();
  const { data: saved = [], isLoading } = useWatchlistQuery();

  if (authReady && !user) {
    return <Navigate to="/login?next=/watchlist" replace />;
  }

  return (
    <section>
      <h1 className="h2 mb-4">Your watchlist</h1>
      {isLoading ? (
        <div className="glass text-center p-5">
          <p className="mb-0">Loading your watchlist…</p>
        </div>
      ) : saved.length > 0 ? (
        <div className="cards">
          {saved.map((movie) => (
            <MovieCard key={movie.id} movie={movie} removeMode />
          ))}
        </div>
      ) : (
        <div className="glass text-center p-5">
          <h3 className="h5">Your watchlist is empty</h3>
          <p>Save a film or series to watch it later.</p>
          <Link className="btn-x sun" to="/">
            Browse catalog
          </Link>
        </div>
      )}
    </section>
  );
};
