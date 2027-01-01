import React, { useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toThumbUrl } from '../api/client';
import {
  useMovieDetailQuery,
  useMoviesQuery,
  useToggleWatchlistMutation,
  useWatchlistQuery,
} from '../api/queries';
import { ReviewSection } from '../components/ReviewSection';
import { TrailerModal } from '../components/TrailerModal';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';
import { getMovieParts } from '../utils/franchises';

export const MovieDetailPage: React.FC = () => {
  const { slug } = useParams<{ slug: string }>();
  const { user } = useAuth();
  const { lowMotion } = usePreferences();
  const { data: movie, isLoading, isError } = useMovieDetailQuery(slug);
  const { data: allMovies = [] } = useMoviesQuery();
  const { data: watchlist = [] } = useWatchlistQuery();
  const toggleMutation = useToggleWatchlistMutation();
  const [trailerOpen, setTrailerOpen] = useState(false);
  const posterRef = useRef<HTMLDivElement | null>(null);

  const franchiseParts = useMemo(
    () => (movie ? getMovieParts(movie, allMovies) : []),
    [movie, allMovies]
  );

  const seasonCards = useMemo(() => {
    if (!movie || movie.media_type !== 'series') return [];
    const eps = movie.episodes ?? [];
    const bySeason = new Map<number, typeof eps>();
    for (const ep of eps) {
      const list = bySeason.get(ep.season_number) ?? [];
      list.push(ep);
      bySeason.set(ep.season_number, list);
    }
    const seasonNums = Array.from(bySeason.keys()).sort((a, b) => a - b);
    if (seasonNums.length > 0) {
      return seasonNums.map((num) => {
        const list = bySeason.get(num)!;
        return {
          seasonNumber: num,
          episodeCount: list.length,
          firstEpisodeId: list[0]?.id ?? null,
          thumbUrl: list[0]?.still_url || movie.poster_url,
        };
      });
    }
    const fallbackCount = Math.max(1, movie.seasons_count || 1);
    return Array.from({ length: fallbackCount }, (_, idx) => ({
      seasonNumber: idx + 1,
      episodeCount: 0,
      firstEpisodeId: null as string | null,
      thumbUrl: movie.poster_url,
    }));
  }, [movie]);

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lowMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = posterRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `perspective(700px) rotateY(${px * 16}deg) rotateX(${-py * 16}deg) scale(1.03)`;
  };

  const handleLeave = () => {
    if (posterRef.current) posterRef.current.style.transform = '';
  };

  if (isError) {
    return (
      <div className="glass text-center p-5">
        <h1 className="h3 mb-3">Title not found</h1>
        <Link className="btn-x sun" to="/">
          Back to catalog
        </Link>
      </div>
    );
  }

  if (isLoading || !movie) {
    return (
      <div className="glass text-center p-5">
        <p className="mb-0">Loading film details…</p>
      </div>
    );
  }

  const saved = Boolean(movie.in_watchlist) || watchlist.some((w) => w.id === movie.id);
  const firstEp = movie.episodes?.[0];
  const watchTarget =
    movie.media_type === 'series' && firstEp
      ? `/watch/${movie.slug}?ep=${firstEp.id}`
      : `/watch/${movie.slug}`;

  return (
    <section id="movie">
      <div className="row g-4">
        <div className="col-md-4">
          <div
            ref={posterRef}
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
                IMDb {movie.rating != null ? `${movie.rating}/10` : 'N/A'}
              </span>
              <span className="chip">{movie.release_year}</span>
              <span className="chip">
                {movie.media_type === 'series'
                  ? `Series · ${movie.seasons_count || seasonCards.length} Seasons`
                  : 'Movie'}
              </span>
              {movie.genres.map((g) => (
                <span key={g} className="chip">
                  {g}
                </span>
              ))}
              {movie.has_hls && <span className="chip score">HLS Stream Ready</span>}
            </p>
            <div className="lead" style={{ whiteSpace: 'pre-line' }}>
              {movie.description}
            </div>

            <h2 className="h6 mt-4">Actors</h2>
            <p>{movie.actors.length > 0 ? movie.actors.join(', ') : 'N/A'}</p>

            <h2 className="h6">Directors</h2>
            <p>{movie.directors.length > 0 ? movie.directors.join(', ') : 'N/A'}</p>

            <div className="d-flex flex-wrap gap-3 mt-4">
              <Link className="btn-x sun" to={watchTarget}>
                ▶ Watch now
              </Link>
              {movie.trailer_url && (
                <button
                  type="button"
                  className="btn-x sea"
                  onClick={() => setTrailerOpen(true)}
                >
                  Play Trailer
                </button>
              )}
              {user ? (
                <button
                  type="button"
                  className={`btn-x ${saved ? '' : 'sea'}`}
                  onClick={() => toggleMutation.mutate({ movie, nextSaved: !saved })}
                >
                  {saved ? 'Remove from Watchlist' : 'Add to Watchlist'}
                </button>
              ) : (
                <Link className="btn-x" to={`/login?next=/movie/${movie.slug}`}>
                  Login to add to watchlist
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>

      {movie.media_type === 'movie' && franchiseParts.length > 1 && (
        <section className="glass p-4 mt-4">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
            <h2 className="h5 m-0">Parts in this Collection ({franchiseParts.length})</h2>
          </div>
          <div className="d-flex flex-wrap gap-3">
            {franchiseParts.map((part, idx) => {
              const isCurrent = part.slug === movie.slug;
              return (
                <Link
                  key={part.slug}
                  to={`/movie/${part.slug}`}
                  className={`glass p-2 d-flex align-items-center gap-3 text-decoration-none${isCurrent ? ' border border-warning' : ''}`}
                  style={{ minWidth: 240, maxWidth: 320, borderRadius: 14 }}
                >
                  {part.poster_url && (
                    <img
                      src={toThumbUrl(part.poster_url)}
                      alt={part.title}
                      loading="lazy"
                      style={{ width: 52, height: 78, objectFit: 'cover', borderRadius: 8 }}
                    />
                  )}
                  <div className="text-white">
                    <div className="small opacity-75">
                      Part {idx + 1} · {part.release_year}
                    </div>
                    <div className="fw-bold">{part.title}</div>
                    {part.rating != null && (
                      <div className="small text-warning">★ {part.rating}</div>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {movie.media_type === 'series' && seasonCards.length > 0 && (
        <section className="glass p-4 mt-4">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
            <h2 className="h5 m-0">Seasons ({seasonCards.length})</h2>
          </div>
          <div className="d-flex flex-wrap gap-3">
            {seasonCards.map((sc) => {
              const target = sc.firstEpisodeId
                ? `/watch/${movie.slug}?ep=${sc.firstEpisodeId}`
                : `/watch/${movie.slug}`;
              return (
                <Link
                  key={sc.seasonNumber}
                  to={target}
                  className="glass p-2 d-flex align-items-center gap-3 text-decoration-none"
                  style={{ minWidth: 230, maxWidth: 300, borderRadius: 14 }}
                >
                  {sc.thumbUrl && (
                    <img
                      src={toThumbUrl(sc.thumbUrl)}
                      alt={`${movie.title} Season ${sc.seasonNumber}`}
                      loading="lazy"
                      style={{ width: 52, height: 78, objectFit: 'cover', borderRadius: 8 }}
                    />
                  )}
                  <div className="text-white">
                    <div className="fw-bold">Season {sc.seasonNumber}</div>
                    <div className="small opacity-75">
                      {sc.episodeCount > 0 ? `${sc.episodeCount} Episodes` : movie.title}
                    </div>
                    <div className="small text-warning mt-1">▶ Watch Season</div>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      <ReviewSection slug={movie.slug} />

      <TrailerModal
        open={trailerOpen}
        title={movie.title}
        trailerUrl={movie.trailer_url}
        onClose={() => setTrailerOpen(false)}
      />
    </section>
  );
};
