import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import type { Movie } from '../types';

const KX = [-6, 5, -4, 6, -5, 4, -6, 5];
const KY = [3, -5, 4, -3, 5, -4, 3, -5];

export const MoviesRoomPage: React.FC = () => {
  const { movies, watchlistIds, toggleWatchlist } = useApp();
  const roomRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [selected, setSelected] = useState<Movie | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (selected && !dlg.open) {
      dlg.showModal();
    } else if (!selected && dlg.open) {
      dlg.close();
    }
  }, [selected]);

  const handleRoomPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const room = roomRef.current;
    if (!room) return;
    const buttons = room.querySelectorAll<HTMLButtonElement>('.reel');
    buttons.forEach((btn) => {
      const b = btn.getBoundingClientRect();
      btn.style.setProperty('--x', `${e.clientX - b.left}px`);
      btn.style.setProperty('--y', `${e.clientY - b.top}px`);
    });
  };

  const handleRoomPointerLeave = () => {
    const room = roomRef.current;
    if (!room) return;
    const buttons = room.querySelectorAll<HTMLButtonElement>('.reel');
    buttons.forEach((btn) => {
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

  const handleDialogClick = (e: React.MouseEvent<HTMLDialogElement>) => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const b = dlg.getBoundingClientRect();
    const outside =
      e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom;
    if (outside) {
      closeSpotlight();
    }
  };

  const isSaved = selected ? watchlistIds.has(selected.id) : false;

  return (
    <section>
      <h1 className="h2 mb-1">Screening room</h1>
      <p className="mb-3">Move the light over a poster. Click one to open it.</p>

      <div
        className="room"
        ref={roomRef}
        onPointerMove={handleRoomPointerMove}
        onPointerLeave={handleRoomPointerLeave}
      >
        {movies.map((m, i) => {
          const isPlaying = playingId === m.id;
          return (
            <button
              key={m.id}
              type="button"
              className="reel"
              aria-label={`${m.title}, open`}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') setPlayingId(m.id);
              }}
              onPointerLeave={() => setPlayingId((prev) => (prev === m.id ? null : prev))}
              onFocus={() => setPlayingId(m.id)}
              onBlur={() => setPlayingId((prev) => (prev === m.id ? null : prev))}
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
                <i className="bars" />
                <span className="tag">● Teaser</span>
                <i className="prog" />
              </div>
              <span className="cap">{m.title}</span>
            </button>
          );
        })}
      </div>

      <dialog
        ref={dialogRef}
        className="spot glass"
        aria-labelledby="sp-t"
        onClose={() => setSelected(null)}
        onClick={handleDialogClick}
      >
        {selected && (
          <>
            <div className="beam" aria-hidden="true" />
            <button
              type="button"
              className="btn-close"
              aria-label="Close"
              onClick={closeSpotlight}
            />
            <div className="row g-4 align-items-center position-relative">
              <div className="col-sm-5">
                <div
                  className="poster spot-poster playing"
                  style={{ '--kx': '-5%', '--ky': '4%' } as React.CSSProperties}
                >
                  {selected.poster_url && (
                    <img className="art" src={selected.poster_url} alt={selected.title} />
                  )}
                  <i className="bars" />
                  <span className="tag">● Teaser</span>
                  <i className="prog" />
                </div>
              </div>
              <div className="col-sm-7">
                <h2 className="h3" id="sp-t">
                  {selected.title}
                </h2>
                <p className="d-flex flex-wrap gap-2">
                  {selected.imdb_rating != null && (
                    <span className="chip score">★ {selected.imdb_rating}</span>
                  )}
                  <span className="chip">{selected.year}</span>
                  <span className="chip">{selected.genre}</span>
                </p>
                <p>{selected.description}</p>
                <div className="d-flex flex-wrap gap-2">
                  <Link
                    className="btn-x sun"
                    to={`/movie/${selected.id}/watch`}
                    onClick={closeSpotlight}
                  >
                    Watch now
                  </Link>
                  <Link
                    className="btn-x sea"
                    to={`/movie/${selected.id}`}
                    onClick={closeSpotlight}
                  >
                    Details
                  </Link>
                  <button
                    type="button"
                    className="btn-x"
                    onClick={async () => {
                      await toggleWatchlist(selected);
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
