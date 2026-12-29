import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toTrailerPreviewUrl, toYouTubeEmbedUrl } from '../api/client';
import {
  useDiscoverCatalogQuery,
  useMoviesQuery,
  useToggleWatchlistMutation,
  useWatchlistQuery,
} from '../api/queries';
import type { Movie } from '../types';

const KX = [-6, 5, -4, 6, -5, 4, -6, 5];
const KY = [3, -5, 4, -3, 5, -4, 3, -5];

/**
 * Screening Room:
 * - Desktop: Real-time cursor flashlight spotlight + hover muted 5s preview clip / Ken Burns
 * - Mobile / Touch devices: IntersectionObserver automatically lights up the centered poster
 *   and plays its muted <500KB teaser clip.
 */
export const ScreeningRoomPage: React.FC = () => {
  const [sourceMode, setSourceMode] = useState<'library' | 'live-movie' | 'live-series'>('library');
  const [liveFeed, setLiveFeed] = useState<'top' | 'imdbRating' | 'year'>('top');
  const [liveSkip, setLiveSkip] = useState(0);
  const [liveItems, setLiveItems] = useState<Movie[]>([]);

  const isLive = sourceMode !== 'library';
  const { data: localMovies = [] } = useMoviesQuery();
  const { data: liveData, isFetching: liveFetching } = useDiscoverCatalogQuery(
    {
      media_type: sourceMode === 'live-series' ? 'series' : 'movie',
      feed: liveFeed,
      skip: liveSkip,
      limit: 24,
    },
    isLive
  );

  useEffect(() => {
    if (!liveData?.items) return;
    setLiveItems((prev) => {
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

  const movies = isLive ? liveItems : localMovies;
  const { data: watchlist = [] } = useWatchlistQuery();
  const toggleMutation = useToggleWatchlistMutation();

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

  const handleRoomPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isTouch || !roomRef.current) return;
    const buttons = roomRef.current.querySelectorAll<HTMLButtonElement>('.reel');
    buttons.forEach((btn) => {
      const b = btn.getBoundingClientRect();
      btn.style.setProperty('--x', `${e.clientX - b.left}px`);
      btn.style.setProperty('--y', `${e.clientY - b.top}px`);
    });
  };

  const handleRoomPointerLeave = () => {
    if (isTouch || !roomRef.current) return;
    roomRef.current.querySelectorAll<HTMLButtonElement>('.reel').forEach((btn) => {
      btn.style.removeProperty('--x');
      btn.style.removeProperty('--y');
    });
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
    ? Boolean(selected.in_watchlist) || watchlist.some((w) => w.id === selected.id)
    : false;

  return (
    <section>
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
        <div>
          <h1 className="h2 mb-1">Screening room</h1>
          <p className="mb-0">
            {isTouch
              ? 'Scroll to center a poster under the spotlight. Tap one to open it.'
              : 'Hover over any poster to play its trailer. Click one to open it.'}
          </p>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <button
            type="button"
            className={`btn-x${sourceMode === 'library' ? ' sun' : ''}`}
            onClick={() => {
              setSourceMode('library');
              setPlayingId(null);
            }}
          >
            Library
          </button>
          <button
            type="button"
            className={`btn-x${sourceMode === 'live-movie' ? ' sun' : ''}`}
            onClick={() => {
              setSourceMode('live-movie');
              setLiveSkip(0);
              setLiveItems([]);
              setPlayingId(null);
            }}
          >
            Live Movies
          </button>
          <button
            type="button"
            className={`btn-x${sourceMode === 'live-series' ? ' sun' : ''}`}
            onClick={() => {
              setSourceMode('live-series');
              setLiveSkip(0);
              setLiveItems([]);
              setPlayingId(null);
            }}
          >
            Live Series
          </button>
        </div>
      </div>

      {isLive && (
        <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
          {(['top', 'imdbRating', 'year'] as const).map((feedKey) => (
            <button
              key={feedKey}
              type="button"
              className={`btn-x${liveFeed === feedKey ? ' sea' : ''}`}
              onClick={() => {
                setLiveFeed(feedKey);
                setLiveSkip(0);
                setLiveItems([]);
                setPlayingId(null);
              }}
            >
              {feedKey === 'top' ? 'Popular' : feedKey === 'imdbRating' ? 'Top IMDb' : 'New'}
            </button>
          ))}
          <span className="chip ms-auto">Live · 0 DB storage</span>
        </div>
      )}

      <div
        className="room"
        ref={roomRef}
        onPointerMove={handleRoomPointerMove}
        onPointerLeave={handleRoomPointerLeave}
      >
        {movies.map((m, i) => {
          const isPlaying = playingId === m.id;
          const trailerPreview = isPlaying ? toTrailerPreviewUrl(m.trailer_url) : '';
          const badgeLabel = m.trailer_url
            ? '● Trailer'
            : m.preview_clip_url
              ? '● 5s Clip'
              : '● Teaser';
          return (
            <button
              key={m.id}
              data-id={m.id}
              type="button"
              className={`reel${isTouch && isPlaying ? ' lit' : ''}`}
              aria-label={`${m.title}, open`}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') scheduleHoverPlay(m.id);
              }}
              onPointerLeave={() => {
                if (!isTouch) cancelHoverPlay(m.id);
              }}
              onFocus={() => setPlayingId(m.id)}
              onBlur={() => {
                if (!isTouch) cancelHoverPlay(m.id);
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
                  <img className="art" src={m.poster_url} alt={m.title} loading="lazy" />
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

      {isLive && liveData?.has_more && (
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
