import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toThumbUrl } from '../api/client';
import { useDiscoverCatalogQuery, useMoviesQuery } from '../api/queries';
import { ContinueWatchingRow } from '../components/ContinueWatchingRow';
import { FilterBar } from '../components/FilterBar';
import { MovieCard } from '../components/MovieCard';
import type { Movie, MovieFilters } from '../types';
import { collapseFranchiseMovies, type GroupedEntry } from '../utils/franchises';

function isReadyLocalPoster(m: Movie): boolean {
  return Boolean(m.poster_url && m.poster_url.includes('/posters/'));
}

function groupShelves(entries: GroupedEntry[]): [string, GroupedEntry[]][] {
  const buckets = new Map<string, GroupedEntry[]>();
  for (const entry of entries) {
    const m = entry.movie;
    const primary = m.genres[0] || (m.media_type === 'series' ? 'Series' : 'Featured');
    const list = buckets.get(primary) ?? [];
    list.push(entry);
    buckets.set(primary, list);
  }
  return Array.from(buckets.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 8);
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
  const [visibleCount, setVisibleCount] = useState(48);
  const moreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery((filters.q || '').trim());
    }, 320);
    return () => window.clearTimeout(t);
  }, [filters.q]);

  const { data: allMovies = [] } = useMoviesQuery();
  const { data: filteredLocal = [], isLoading } = useMoviesQuery(filters);

  // Live Cinemeta fallback ONLY when the user actively searches (tiny ~10KB JSON)
  const { data: liveSearchData } = useDiscoverCatalogQuery(
    {
      media_type:
        filters.media_type === 'movie' || filters.media_type === 'series'
          ? filters.media_type
          : 'all',
      search: debouncedQuery,
      limit: 20,
    },
    debouncedQuery.length >= 2
  );

  // Curated IMDb >= 7.5 titles with already-cached local MinIO posters for instant default browsing
  const curatedTopMovies = useMemo(() => {
    const top = allMovies.filter((m) => (m.rating ?? 0) >= 7.5 && isReadyLocalPoster(m));
    return top.length >= 20 ? top : allMovies;
  }, [allMovies]);

  const hasActiveFilters = Boolean(
    filters.q?.trim() ||
      (filters.genre && filters.genre !== 'all') ||
      (filters.media_type && filters.media_type !== 'all') ||
      filters.year_min ||
      filters.rating_min ||
      (filters.sort && filters.sort !== 'featured')
  );

  // Merge local MongoDB search results + live Cinemeta search results (deduplicated)
  const activeResults = useMemo(() => {
    if (!hasActiveFilters) return curatedTopMovies;
    if (!debouncedQuery || !liveSearchData?.items?.length) return filteredLocal;
    const seen = new Set(
      filteredLocal.map((m) => `${m.media_type}:${m.title.trim().toLowerCase()}`)
    );
    const merged = [...filteredLocal];
    for (const item of liveSearchData.items) {
      const k = `${item.media_type}:${item.title.trim().toLowerCase()}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(item);
      }
    }
    return merged;
  }, [hasActiveFilters, curatedTopMovies, filteredLocal, debouncedQuery, liveSearchData]);

  useEffect(() => {
    setVisibleCount(48);
  }, [filters, debouncedQuery]);

  useEffect(() => {
    const el = moreRef.current;
    if (!el || visibleCount >= activeResults.length) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((c) => Math.min(c + 48, activeResults.length));
        }
      },
      { rootMargin: '500px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [visibleCount, activeResults.length]);

  const featured = useMemo(
    () =>
      allMovies.find((m) => m.featured) ??
      curatedTopMovies[0] ??
      allMovies[0] ??
      null,
    [allMovies, curatedTopMovies]
  );

  const allGenres = useMemo(() => {
    const set = new Set<string>();
    allMovies.forEach((m) => m.genres.forEach((g) => set.add(g)));
    return Array.from(set).sort();
  }, [allMovies]);

  const groupedCurated = useMemo(
    () => collapseFranchiseMovies(curatedTopMovies),
    [curatedTopMovies]
  );

  const groupedActive = useMemo(
    () => collapseFranchiseMovies(activeResults),
    [activeResults]
  );

  const shelves = useMemo(() => groupShelves(groupedCurated), [groupedCurated]);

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
          {hasActiveFilters ? 'Matching films and series' : 'Top rated (IMDb 7.5+)'}
        </h2>
        <span className="chip">
          {hasActiveFilters
            ? `${activeResults.length} matches`
            : `${curatedTopMovies.length} top · ${allMovies.length} indexed`}
        </span>
      </div>

      <FilterBar filters={filters} genres={allGenres} onChange={setFilters} />

      {isLoading && activeResults.length === 0 ? (
        <div className="glass text-center p-5">
          <p className="mb-0">Loading films after dusk…</p>
        </div>
      ) : activeResults.length === 0 ? (
        <div className="glass text-center p-5">
          <h3 className="h5">No matching titles</h3>
          <p className="mb-0">Try widening your genre, year, or rating filters.</p>
        </div>
      ) : hasActiveFilters ? (
        <>
          <div className="cards">
            {groupedActive.slice(0, visibleCount).map(({ movie: m, partsCount }) => (
              <MovieCard key={m.slug} movie={m} partsCount={partsCount} />
            ))}
          </div>
          <div ref={moreRef} style={{ height: 1 }} />
        </>
      ) : (
        <div>
          {shelves.map(([genreName, list]) => (
            <section className="mb-4" key={genreName}>
              <h3 className="h6">{genreName}</h3>
              <div className="shelf">
                {list.slice(0, 16).map(({ movie: m, partsCount }) => (
                  <Link
                    key={m.slug}
                    className="hang"
                    to={`/movie/${m.slug}`}
                    aria-label={`${m.title}, details`}
                  >
                    <div className="poster">
                      {m.poster_url ? (
                        <img
                          className="art"
                          src={toThumbUrl(m.poster_url)}
                          alt={m.title}
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <span className="p-2">{m.title}</span>
                      )}
                      {m.rating != null && (
                        <span className="score">
                          ★ {m.rating}
                          {partsCount > 1 ? ` · ${partsCount}P` : ''}
                        </span>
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
