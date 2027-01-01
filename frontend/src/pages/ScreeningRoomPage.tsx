import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toThumbUrl, toTrailerPreviewUrl, toYouTubeEmbedUrl } from '../api/client';
import { useMoviesQuery, useToggleWatchlistMutation, useWatchlistQuery } from '../api/queries';
import type { Movie } from '../types';
import { collapseFranchiseMovies } from '../utils/franchises';

const KX = [-6, 5, -4, 6, -5, 4, -6, 5];
const KY = [3, -5, 4, -3, 5, -4, 3, -5];

/**
 * Screening Room:
 * - Instant full catalog served directly from MongoDB (pre-synced from Cinemeta, zero live wait)
 * - Desktop: Real-time cursor flashlight spotlight + hover muted trailer playback
 * - Mobile / Touch devices: IntersectionObserver automatically lights up the centered poster
 *   and plays its muted trailer preview.
 */
export const ScreeningRoomPage: React.FC = () => {
  const [filterMode, setFilterMode] = useState<'all' | 'movie' | 'series'>('all');
  const [visibleCount, setVisibleCount] = useState(48);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const { data: allMovies = [] } = useMoviesQuery();
  const { data: watchlist = [] } = useWatchlistQuery();
  const toggleMutation = useToggleWatchlistMutation();

  const curatedMovies = useMemo(() => {
    const top = allMovies.filter(
      (m) => (m.rating ?? 0) >= 7.5 && Boolean(m.poster_url && m.poster_url.includes('/posters/'))
    );
    const base = top.length >= 20 ? top : allMovies;
    return collapseFranchiseMovies(base).map((e) => e.movie);
  }, [allMovies]);

  const movies = useMemo(() => {
    if (filterMode === 'all') return curatedMovies;
    return curatedMovies.filter((m) => m.media_type === filterMode);
  }, [curatedMovies, filterMode]);

  useEffect(() => {
    setVisibleCount(48);
  }, [filterMode]);

  useEffect(() => {
    const el = moreRef.current;
    if (!el || visibleCount >= movies.length) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((c) => Math.min(c + 48, movies.length));
        }
      },
      { rootMargin: '600px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [visibleCount, movies.length]);

  const visibleMovies = useMemo(() => movies.slice(0, visibleCount), [movies, visibleCount]);

  const roomRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const [selected, setSelected] = useState<Movie | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [isTouch, setIsTouch] = useState(false);

  const scheduleHoverPlay = (id: string) => {
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      setPlayingId(id);
    }, 240);
  };

  const cancelHoverPlay = (id: string) => {
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setPlayingId((prev) => (prev === id ? null : prev));
  };

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const touchCapable =
      window.matchMedia('(hover: none)').matches || 'ontouchstart' in window;
    setIsTouch(touchCapable);
  }, []);

  // Mobile IntersectionObserver: automatically spotlight & play centered poster
  useEffect(() => {
    if (!isTouch || !roomRef.current || movies.length === 0) return;
    const room = roomRef.current;
    const cards = Array.from(room.querySelectorAll<HTMLButtonElement>('.reel'));

    const observer = new IntersectionObserver(
      (entries) => {
        let bestId: string | null = null;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            bestRatio = entry.intersectionRatio;
            bestId = entry.target.getAttribute('data-id');
          }
        }
        if (bestId) setPlayingId(bestId);
      },
      { rootMargin: '-25% 0px -25% 0px', threshold: [0.4, 0.7, 0.9] }
    );

    cards.forEach((c) => observer.observe(c));
    return () => observer.disconnect();
  }, [isTouch, movies]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (selected && !dlg.open) dlg.showModal();
    else if (!selected && dlg.open) dlg.close();
  }, [selected]);

  const handleCardPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (isTouch) return;
    const btn = e.currentTarget;
    const b = btn.getBoundingClientRect();
    btn.style.setProperty('--x', `${e.clientX - b.left}px`);
    btn.style.setProperty('--y', `${e.clientY - b.top}px`);
  };

  const handleCardPointerLeave = (e: React.PointerEvent<HTMLButtonElement>, slug: string) => {
    if (!isTouch) {
      e.currentTarget.style.removeProperty('--x');
      e.currentTarget.style.removeProperty('--y');
      cancelHoverPlay(slug);
    }
  };

  const openSpotlight = (movie: Movie, e: React.MouseEvent<HTMLButtonElement>) => {
    const dlg = dialogRef.current;
    if (dlg) {
      const b = e.currentTarget.getBoundingClientRect();
      dlg.style.setProperty('--dx', `${b.left + b.width / 2 - window.innerWidth / 2}px`);
      dlg.style.setProperty('--dy', `${b.top + b.height / 2 - window.innerHeight / 2}px`);
    }
    setSelected(movie);
  };

  const closeSpotlight = () => {
    dialogRef.current?.close();
    setSelected(null);
  };

  const isSaved = selected
    ? Boolean(selected.in_watchlist) ||
      watchlist.some((w) => w.slug === selected.slug || w.id === selected.id)
    : false;

  return (
    <section>
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div>
          <h1 className="h2 mb-1">Screening room</h1>
          <p className="mb-0">
            {isTouch
              ? 'Scroll to center a poster under the spotlight. Tap one to open it.'
              : 'Hover over any poster to play its trailer. Click one to open it.'}
          </p>
        </div>
        <div className="d-flex flex-wrap align-items-center gap-2">
          {(['all', 'movie', 'series'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className={`btn-x${filterMode === mode ? ' sun' : ''}`}
              onClick={() => {
                setFilterMode(mode);
                setPlayingId(null);
              }}
            >
              {mode === 'all' ? `IMDb 7.5+ (${curatedMovies.length})` : mode === 'movie' ? 'Movies' : 'Series'}
            </button>
          ))}
        </div>
      </div>

      <div className="room" ref={roomRef}>
        {visibleMovies.map((m, i) => {
          const isPlaying = playingId === m.slug;
          const trailerPreview = isPlaying ? toTrailerPreviewUrl(m.trailer_url) : '';
          const badgeLabel = m.trailer_url
            ? '● Trailer'
            : m.preview_clip_url
              ? '● 5s Clip'
              : '● Teaser';
          return (
            <button
              key={m.slug}
              data-id={m.slug}
              type="button"
              className={`reel${isTouch && isPlaying ? ' lit' : ''}`}
              aria-label={`${m.title}, open`}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') scheduleHoverPlay(m.slug);
              }}
              onPointerMove={handleCardPointerMove}
              onPointerLeave={(e) => handleCardPointerLeave(e, m.slug)}
              onFocus={() => setPlayingId(m.slug)}
              onBlur={() => {
                if (!isTouch) cancelHoverPlay(m.slug);
              }}
              onClick={(e) => openSpotlight(m, e)}
            >
              <div
                className={`poster${isPlaying ? ' playing' : ''}`}
                style={
                  {
                    '--kx': `${KX[i % KX.length]}%`,
                    '--ky': `${KY[i % KY.length]}%`,
                  } as React.CSSProperties
                }
              >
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
                {isPlaying && trailerPreview ? (
                  <iframe
                    className="clip clip-embed"
                    src={trailerPreview}
                    title={`${m.title} trailer preview`}
                    allow="autoplay; encrypted-media; picture-in-picture"
                    tabIndex={-1}
                    aria-hidden="true"
                  />
                ) : (
                  isPlaying &&
                  m.preview_clip_url && (
                    <video
                      className="clip"
                      src={m.preview_clip_url}
                      muted
                      loop
                      autoPlay
                      playsInline
                    />
                  )
                )}
                <i className="bars" />
                <span className="tag">{badgeLabel}</span>
                <i className="prog" />
              </div>
              <span className="cap">{m.title}</span>
            </button>
          );
        })}
      </div>

      <div ref={moreRef} style={{ height: 1 }} />

      <dialog
        ref={dialogRef}
        className="spot glass"
        aria-labelledby="sp-t"
        onClose={() => setSelected(null)}
        onClick={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < b.left ||
            e.clientX > b.right ||
            e.clientY < b.top ||
            e.clientY > b.bottom
          ) {
            closeSpotlight();
          }
        }}
      >
        {selected && (
          <>
            <div className="beam" aria-hidden="true" />
            <button type="button" className="btn-close" aria-label="Close" onClick={closeSpotlight} />
            <div className="row g-4 align-items-center position-relative">
              <div className="col-sm-5">
                <div
                  className="poster playing"
                  style={{ '--kx': '-5%', '--ky': '4%' } as React.CSSProperties}
                >
                  {selected.poster_url && (
                    <img className="art" src={selected.poster_url} alt={selected.title} />
                  )}
                  {selected.trailer_url ? (
                    <iframe
                      className="clip clip-spot"
                      src={toYouTubeEmbedUrl(selected.trailer_url, true)}
                      title={`${selected.title} trailer`}
                      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                      allowFullScreen
                    />
                  ) : (
                    selected.preview_clip_url && (
                      <video
                        className="clip"
                        src={selected.preview_clip_url}
                        muted
                        loop
                        autoPlay
                        playsInline
                      />
                    )
                  )}
                  <i className="bars" />
                  <span className="tag">{selected.trailer_url ? '● Trailer' : '● Teaser'}</span>
                  <i className="prog" />
                </div>
              </div>
              <div className="col-sm-7">
                <h2 className="h3" id="sp-t">
                  {selected.title}
                </h2>
                <p className="d-flex flex-wrap gap-2">
                  {selected.rating != null && <span className="chip score">★ {selected.rating}</span>}
                  <span className="chip">{selected.release_year}</span>
                  <span className="chip">{selected.media_type === 'series' ? 'Series' : selected.genres[0]}</span>
                </p>
                <p>{selected.description}</p>
                <div className="d-flex flex-wrap gap-2">
                  <Link className="btn-x sun" to={`/watch/${selected.slug}`} onClick={closeSpotlight}>
                    Watch now
                  </Link>
                  <Link className="btn-x sea" to={`/movie/${selected.slug}`} onClick={closeSpotlight}>
                    Details
                  </Link>
                  <button
                    type="button"
                    className="btn-x"
                    onClick={() => {
                      toggleMutation.mutate({ movie: selected, nextSaved: !isSaved });
                      closeSpotlight();
                    }}
                  >
                    {isSaved ? 'Remove from Watchlist' : 'Add to Watchlist'}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
};
