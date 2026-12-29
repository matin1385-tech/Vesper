import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDiscoverCatalogQuery, useMoviesQuery } from '../api/queries';
import { ContinueWatchingRow } from '../components/ContinueWatchingRow';
import { FilterBar } from '../components/FilterBar';
import { MovieCard } from '../components/MovieCard';
import type { Movie, MovieFilters } from '../types';

const LIVE_GENRES = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Crime',
  'Drama',
  'Fantasy',
  'Horror',
  'Mystery',
  'Romance',
  'Sci-Fi',
  'Thriller',
];

function groupShelves(movies: Movie[]): [string, Movie[]][] {
  const buckets = new Map<string, Movie[]>();
  for (const m of movies) {
    const primary = m.genres[0] || (m.media_type === 'series' ? 'Series' : 'Featured');
    const list = buckets.get(primary) ?? [];
    list.push(m);
    buckets.set(primary, list);
  }
  return Array.from(buckets.entries()).sort((a, b) => b[1].length - a[1].length);
}

export const HomePage: React.FC = () => {
  const [catalogMode, setCatalogMode] = useState<'library' | 'live-movie' | 'live-series'>('library');
  const [liveFeed, setLiveFeed] = useState<'top' | 'imdbRating' | 'year'>('top');
  const [liveGenre, setLiveGenre] = useState<string>('all');
  const [liveSearchInput, setLiveSearchInput] = useState<string>('');
  const [liveSearch, setLiveSearch] = useState<string>('');
  const [liveSkip, setLiveSkip] = useState<number>(0);
  const [accumulatedLive, setAccumulatedLive] = useState<Movie[]>([]);

  const [filters, setFilters] = useState<MovieFilters>({
    q: '',
    genre: 'all',
    media_type: 'all',
    year_min: '',
    rating_min: '',
    sort: 'featured',
  });

  useEffect(() => {
    const t = window.setTimeout(() => {
      setLiveSearch(liveSearchInput.trim());
      setLiveSkip(0);
      setAccumulatedLive([]);
    }, 350);
    return () => window.clearTimeout(t);
  }, [liveSearchInput]);

  const isLive = catalogMode !== 'library';
  const liveMediaType: 'movie' | 'series' = catalogMode === 'live-series' ? 'series' : 'movie';

  const { data: allMovies = [] } = useMoviesQuery();
  const { data: filteredMovies = [], isLoading } = useMoviesQuery(filters);
  const {
    data: liveData,
    isLoading: liveLoading,
    isFetching: liveFetching,
  } = useDiscoverCatalogQuery(
    {
      media_type: liveMediaType,
      feed: liveFeed,
      genre: liveGenre,
      search: liveSearch || undefined,
      skip: liveSkip,
      limit: 24,
    },
    isLive
  );

  useEffect(() => {
    if (!liveData?.items) return;
    setAccumulatedLive((prev) => {
      if (liveSkip === 0) return liveData.items;
      const seen = new Set(prev.map((m) => m.slug));
      const merged = [...prev];
      for (const item of liveData.items) {
        if (!seen.has(item.slug)) {
          seen.add(item.slug);
          merged.push(item);
        }
      }
      return merged;
    });
  }, [liveData, liveSkip]);

  const switchMode = (next: 'library' | 'live-movie' | 'live-series') => {
    setCatalogMode(next);
    setLiveSkip(0);
    setAccumulatedLive([]);
  };

  const featured = useMemo(
    () => allMovies.find((m) => m.featured) ?? allMovies[0] ?? null,
    [allMovies]
  );

  const allGenres = useMemo(() => {
    const set = new Set<string>();
    allMovies.forEach((m) => m.genres.forEach((g) => set.add(g)));
    return Array.from(set).sort();
  }, [allMovies]);

  const hasActiveFilters = Boolean(
    filters.q?.trim() ||
      (filters.genre && filters.genre !== 'all') ||
      (filters.media_type && filters.media_type !== 'all') ||
      filters.year_min ||
      filters.rating_min ||
      (filters.sort && filters.sort !== 'featured')
  );

  const shelves = useMemo(() => groupShelves(filteredMovies), [filteredMovies]);

  return (
    <section>
      {featured && (
        <div className="hero glass mb-5">
          {featured.backdrop_url && (
            <img className="hero-bg" src={featured.backdrop_url} alt="" aria-hidden="true" />
          )}
          <div className="hero-scrim" aria-hidden="true" />
          <div className="d-flex flex-wrap gap-2 mb-2">
            {featured.rating != null && <span className="chip score">IMDb {featured.rating}/10</span>}
            <span className="chip">{featured.release_year}</span>
            <span className="chip">{featured.media_type === 'series' ? 'Series' : 'Movie'}</span>
            {featured.genres.map((g) => (
              <span key={g} className="chip">
                {g}
              </span>
            ))}
            {featured.has_hls && <span className="chip score">HLS Ready</span>}
          </div>
          <h1>{featured.title}</h1>
          <p className="col-md-6">{featured.description}</p>
          <div className="d-flex flex-wrap gap-2">
            <Link className="btn-x sun" to={`/watch/${featured.slug}`}>
              ▶ Watch now
            </Link>
            <Link className="btn-x sea" to={`/movie/${featured.slug}`}>
              Details
            </Link>
          </div>
        </div>
      )}

      <ContinueWatchingRow />

      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h2 className="h4 mb-0">
          {catalogMode === 'library'
            ? 'All films and series'
            : catalogMode === 'live-movie'
              ? 'Global Movies (Live)'
              : 'Global Series (Live)'}
        </h2>
        <div className="d-flex flex-wrap gap-2">
          <button
            type="button"
            className={`btn-x${catalogMode === 'library' ? ' sun' : ''}`}
            onClick={() => switchMode('library')}
          >
            Library ({allMovies.length})
          </button>
          <button
            type="button"
            className={`btn-x${catalogMode === 'live-movie' ? ' sun' : ''}`}
            onClick={() => switchMode('live-movie')}
          >
            Global Movies
          </button>
          <button
            type="button"
            className={`btn-x${catalogMode === 'live-series' ? ' sun' : ''}`}
            onClick={() => switchMode('live-series')}
          >
            Global Series
          </button>
        </div>
      </div>

      {isLive ? (
        <div>
          <div className="glass p-3 mb-4 d-flex flex-wrap align-items-center gap-2">
            <input
              type="search"
              className="form-control"
              style={{ maxWidth: 260 }}
              placeholder="Search global catalog (e.g. Batman, Avatar)…"
              value={liveSearchInput}
              onChange={(e) => setLiveSearchInput(e.target.value)}
            />
            {(['top', 'imdbRating', 'year'] as const).map((feedKey) => (
              <button
                key={feedKey}
                type="button"
                className={`btn-x${liveFeed === feedKey ? ' sea' : ''}`}
                onClick={() => {
                  setLiveFeed(feedKey);
                  setLiveSkip(0);
                  setAccumulatedLive([]);
                }}
              >
                {feedKey === 'top' ? 'Popular' : feedKey === 'imdbRating' ? 'Top IMDb' : 'New'}
              </button>
            ))}
            <select
              className="form-select"
              style={{ maxWidth: 170 }}
              aria-label="Filter by genre"
              value={liveGenre}
              onChange={(e) => {
                setLiveGenre(e.target.value);
                setLiveSkip(0);
                setAccumulatedLive([]);
              }}
            >
              <option value="all">All genres</option>
              {LIVE_GENRES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
            <span className="chip ms-auto">Live · 0 DB storage</span>
          </div>

          {liveLoading && accumulatedLive.length === 0 ? (
            <div className="glass text-center p-5">
              <p className="mb-0">Fetching live global catalog…</p>
            </div>
          ) : accumulatedLive.length === 0 ? (
            <div className="glass text-center p-5">
              <h3 className="h5">No matching live titles</h3>
              <p className="mb-0">Try another search term or genre.</p>
            </div>
          ) : (
            <>
              <div className="cards">
                {accumulatedLive.map((m) => (
                  <MovieCard key={m.slug} movie={m} />
                ))}
              </div>
              {liveData?.has_more && (
                <div className="text-center mt-4">
                  <button
                    type="button"
                    className="btn-x sea"
                    disabled={liveFetching}
                    onClick={() => setLiveSkip((s) => s + 24)}
                  >
                    {liveFetching ? 'Loading more…' : 'Load more (+24)'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          <FilterBar filters={filters} genres={allGenres} onChange={setFilters} />

          {isLoading && filteredMovies.length === 0 ? (
            <div className="glass text-center p-5">
              <p className="mb-0">Loading films after dusk…</p>
            </div>
          ) : filteredMovies.length === 0 ? (
            <div className="glass text-center p-5">
              <h3 className="h5">No matching titles</h3>
              <p className="mb-0">Try widening your genre, year, or rating filters.</p>
            </div>
          ) : hasActiveFilters ? (
            <div className="cards">
              {filteredMovies.map((m) => (
                <MovieCard key={m.id} movie={m} />
              ))}
            </div>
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
                        to={`/movie/${m.slug}`}
                        aria-label={`${m.title}, details`}
                      >
                        <div className="poster">
                          {m.poster_url ? (
                            <img className="art" src={m.poster_url} alt={m.title} loading="lazy" />
                          ) : (
                            <span className="p-2">{m.title}</span>
                          )}
                          {m.rating != null && <span className="score">★ {m.rating}</span>}
                        </div>
                        <b>{m.title}</b>
                      </Link>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
};
