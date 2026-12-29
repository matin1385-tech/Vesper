import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDiscoverCatalogQuery, useMoviesQuery } from '../api/queries';
import { ContinueWatchingRow } from '../components/ContinueWatchingRow';
import { FilterBar } from '../components/FilterBar';
import { MovieCard } from '../components/MovieCard';
import type { Movie, MovieFilters } from '../types';

function mergeUniqueMovies(local: Movie[], live: Movie[]): Movie[] {
  const seenKey = new Set<string>();
  const out: Movie[] = [];
  for (const m of [...local, ...live]) {
    const key = `${m.media_type}:${m.title.trim().toLowerCase()}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    out.push(m);
  }
  return out;
}

function groupShelves(movies: Movie[]): [string, Movie[]][] {
  const buckets = new Map<string, Movie[]>();
  for (const m of movies) {
    const primary = m.genres[0] || (m.media_type === 'series' ? 'Series' : 'Featured');
    const list = buckets.get(primary) ?? [];
    list.push(m);
    buckets.set(primary, list);
  }
  return Array.from(buckets.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 6);
}

export const HomePage: React.FC = () => {
  const [filters, setFilters] = useState<MovieFilters>({
    q: '',
    genre: 'all',
    media_type: 'all',
    year_min: '',
    rating_min: '',
    sort: 'featured',
  });
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [liveSkip, setLiveSkip] = useState(0);
  const [accumulatedLive, setAccumulatedLive] = useState<Movie[]>([]);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery((filters.q || '').trim());
    }, 320);
    return () => window.clearTimeout(t);
  }, [filters.q]);

  // Reset pagination whenever live query parameters change
  useEffect(() => {
    setLiveSkip(0);
    setAccumulatedLive([]);
  }, [debouncedQuery, filters.genre, filters.media_type, filters.sort]);

  const liveFeed: 'top' | 'imdbRating' | 'year' =
    filters.sort === 'rating' ? 'imdbRating' : filters.sort === 'year' ? 'year' : 'top';
  const liveMediaType: 'all' | 'movie' | 'series' =
    filters.media_type === 'movie' || filters.media_type === 'series' ? filters.media_type : 'all';

  const { data: allLocalMovies = [] } = useMoviesQuery();
  const { data: filteredLocalMovies = [], isLoading: localLoading } = useMoviesQuery(filters);
  const {
    data: liveData,
    isLoading: liveLoading,
    isFetching: liveFetching,
  } = useDiscoverCatalogQuery({
    media_type: liveMediaType,
    feed: liveFeed,
    genre: filters.genre && filters.genre !== 'all' ? filters.genre : undefined,
    search: debouncedQuery || undefined,
    skip: liveSkip,
    limit: 50,
  });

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

  // Automatic infinite scroll — loads next batch seamlessly without clicking any button
  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel || !liveData?.has_more || liveFetching) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !liveFetching && liveData?.has_more) {
          setLiveSkip((prev) => prev + 50);
        }
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [liveData?.has_more, liveFetching]);

  const featured = useMemo(
    () => allLocalMovies.find((m) => m.featured) ?? allLocalMovies[0] ?? null,
    [allLocalMovies]
  );

  // Filter live items by client-side year/rating constraints if set
  const filteredLive = useMemo(() => {
    const ymin = filters.year_min ? Number(filters.year_min) : null;
    const rmin = filters.rating_min ? Number(filters.rating_min) : null;
    return accumulatedLive.filter((m) => {
      if (ymin && m.release_year < ymin) return false;
      if (rmin && (m.rating == null || m.rating < rmin)) return false;
      return true;
    });
  }, [accumulatedLive, filters.year_min, filters.rating_min]);

  const unifiedMovies = useMemo(() => {
    const merged = mergeUniqueMovies(filteredLocalMovies, filteredLive);
    if (filters.sort === 'title') {
      return [...merged].sort((a, b) => a.title.localeCompare(b.title));
    }
    if (filters.sort === 'rating') {
      return [...merged].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    }
    if (filters.sort === 'year') {
      return [...merged].sort((a, b) => b.release_year - a.release_year);
    }
    return merged;
  }, [filteredLocalMovies, filteredLive, filters.sort]);

  const allGenres = useMemo(() => {
    const set = new Set<string>([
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
    ]);
    allLocalMovies.forEach((m) => m.genres.forEach((g) => set.add(g)));
    accumulatedLive.forEach((m) => m.genres.forEach((g) => set.add(g)));
    return Array.from(set).sort();
  }, [allLocalMovies, accumulatedLive]);

  const hasActiveFilters = Boolean(
    filters.q?.trim() ||
      (filters.genre && filters.genre !== 'all') ||
      (filters.media_type && filters.media_type !== 'all') ||
      filters.year_min ||
      filters.rating_min ||
      (filters.sort && filters.sort !== 'featured')
  );

  const shelves = useMemo(() => groupShelves(unifiedMovies), [unifiedMovies]);
  const isInitialLoading = localLoading && liveLoading && unifiedMovies.length === 0;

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
        <h2 className="h4 mb-0">All films and series</h2>
        <span className="chip">{unifiedMovies.length} titles · Live catalog</span>
      </div>

      <FilterBar filters={filters} genres={allGenres} onChange={setFilters} />

      {isInitialLoading ? (
        <div className="glass text-center p-5">
          <p className="mb-0">Loading films after dusk…</p>
        </div>
      ) : unifiedMovies.length === 0 ? (
        <div className="glass text-center p-5">
          <h3 className="h5">No matching titles</h3>
          <p className="mb-0">Try widening your genre, year, or rating filters.</p>
        </div>
      ) : hasActiveFilters ? (
        <div className="cards">
          {unifiedMovies.map((m) => (
            <MovieCard key={m.slug} movie={m} />
          ))}
        </div>
      ) : (
        <div>
          {shelves.map(([genreName, list]) => (
            <section className="mb-4" key={genreName}>
              <h3 className="h6">{genreName}</h3>
              <div className="shelf">
                {list.slice(0, 18).map((m) => (
                  <Link
                    key={m.slug}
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

          <h3 className="h5 mt-4 mb-3">Explore everything</h3>
          <div className="cards">
            {unifiedMovies.map((m) => (
              <MovieCard key={m.slug} movie={m} />
            ))}
          </div>
        </div>
      )}

      <div ref={loadMoreRef} className="text-center py-4">
        {liveFetching && <span className="chip">Loading more titles…</span>}
      </div>
    </section>
  );
};
