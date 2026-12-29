import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import type { Movie } from '../types';

function groupShelves(movies: Movie[]): [string, Movie[]][] {
  const buckets = new Map<string, Movie[]>();
  for (const m of movies) {
    const primary = m.genre.split(/[,/]/)[0].trim() || 'Featured';
    const list = buckets.get(primary) ?? [];
    list.push(m);
    buckets.set(primary, list);
  }
  return Array.from(buckets.entries()).sort((a, b) => b[1].length - a[1].length);
}

export const HomePage: React.FC = () => {
  const { movies, loadingMovies } = useApp();
  const [query, setQuery] = useState('');

  const featured = useMemo(
    () => movies.find((m) => m.featured) ?? movies[0] ?? null,
    [movies]
  );

  const shelves = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? movies.filter(
          (m) =>
            m.title.toLowerCase().includes(needle) ||
            m.genre.toLowerCase().includes(needle) ||
            String(m.year).includes(needle) ||
            m.actors.some((a) => a.toLowerCase().includes(needle)) ||
            m.directors.some((d) => d.toLowerCase().includes(needle))
        )
      : movies;
    return groupShelves(filtered);
  }, [movies, query]);

  return (
    <section>
      {featured && (
        <div className="hero glass mb-5">
          {featured.poster_url && (
            <img className="hero-bg" src={featured.poster_url} alt="" aria-hidden="true" />
          )}
          <div className="hero-scrim" aria-hidden="true" />
          <div className="d-flex flex-wrap gap-2 mb-2">
            {featured.imdb_rating != null && (
              <span className="chip score">IMDb {featured.imdb_rating}/10</span>
            )}
            <span className="chip">{featured.year}</span>
            <span className="chip">{featured.genre}</span>
          </div>
          <h1>{featured.title}</h1>
          <p className="col-md-6">{featured.description}</p>
          <div className="d-flex flex-wrap gap-2">
            <Link className="btn-x sun" to={`/movie/${featured.id}`}>
              Details
            </Link>
            <Link className="btn-x sea" to={`/movie/${featured.id}/watch`}>
              Watch now
            </Link>
          </div>
        </div>
      )}

      <h2 className="h4 mb-3">All films and series</h2>
      <div className="search-wrap">
        <input
          className="form-control mb-4"
          type="search"
          placeholder="Search by title, genre, year, actor or director"
          aria-label="Search films"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {loadingMovies && movies.length === 0 ? (
        <div className="glass text-center p-5">
          <p className="mb-0">Loading films after dusk…</p>
        </div>
      ) : movies.length === 0 ? (
        <div className="glass text-center p-5">
          <h3 className="h5">No films yet</h3>
          <p className="mb-0">New titles will show up here.</p>
        </div>
      ) : shelves.length === 0 ? (
        <p className="glass p-4 text-center search-wrap">
          No film matches your search. Try another title or genre.
        </p>
      ) : (
        <div>
          {shelves.map(([genreName, list]) => (
            <section className="mb-4" key={genreName}>
              <h3 className="h6">{genreName}</h3>
              <div className="shelf">
                {list.map((m) => (
                  <Link
                    key={m.id}
                    className="hang"
                    to={`/movie/${m.id}`}
                    aria-label={`${m.title}, details`}
                  >
                    <div className="poster">
                      {m.poster_url ? (
                        <img className="art" src={m.poster_url} alt={m.title} loading="lazy" />
                      ) : (
                        <span className="p-2">{m.title}</span>
                      )}
                      {m.imdb_rating != null && (
                        <span className="score">★ {m.imdb_rating}</span>
                      )}
                    </div>
                    <b>{m.title}</b>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  );
};
