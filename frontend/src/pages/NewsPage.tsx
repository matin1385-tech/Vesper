import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';

export const NewsPage: React.FC = () => {
  const { news } = useApp();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (activeIndex !== null && !dlg.open) {
      dlg.showModal();
    } else if (activeIndex === null && dlg.open) {
      dlg.close();
    }
  }, [activeIndex]);

  const openStory = (index: number, e: React.MouseEvent<HTMLButtonElement>) => {
    const dlg = dialogRef.current;
    if (dlg) {
      const b = e.currentTarget.getBoundingClientRect();
      dlg.style.setProperty('--dx', `${b.left + b.width / 2 - window.innerWidth / 2}px`);
      dlg.style.setProperty('--dy', `${b.top + b.height / 2 - window.innerHeight / 2}px`);
    }
    setActiveIndex(index);
  };

  const closeStory = () => {
    dialogRef.current?.close();
    setActiveIndex(null);
  };

  const handleDialogClick = (e: React.MouseEvent<HTMLDialogElement>) => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const b = dlg.getBoundingClientRect();
    const outside =
      e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom;
    if (outside) closeStory();
  };

  const currentStory = activeIndex !== null ? news[activeIndex] : null;

  return (
    <section>
      <h1 className="h2 mb-1">Film news</h1>
      <p className="mb-3">Pick a story to read it.</p>

      {news.length === 0 ? (
        <div className="glass text-center p-5">
          <p className="mb-0">No stories published yet.</p>
        </div>
      ) : (
        <div className="row g-4">
          {news.map((item, idx) => (
            <div className="col-md-6 col-lg-4" key={item.id}>
              <button
                type="button"
                className="ncard glass"
                onClick={(e) => openStory(idx, e)}
              >
                <div className="thumb mb-3">
                  {item.poster_url && (
                    <img className="art" src={item.poster_url} alt={item.title} loading="lazy" />
                  )}
                </div>
                <span className="chip">{item.date_label}</span>{' '}
                <span className="chip">{item.category}</span>
                <h2 className="h6 mt-2">{item.title}</h2>
                <p className="ex">{item.paragraphs[0]}</p>
                <span className="more">Read story</span>
              </button>
            </div>
          ))}
        </div>
      )}

      <dialog
        ref={dialogRef}
        className="spot npost glass"
        aria-labelledby="np-t"
        onClose={() => setActiveIndex(null)}
        onClick={handleDialogClick}
      >
        {currentStory && (
          <>
            <div className="beam" aria-hidden="true" />
            <button
              type="button"
              className="btn-close"
              aria-label="Close"
              onClick={closeStory}
            />
            <div className="position-relative">
              <div className="thumb big">
                {currentStory.poster_url && (
                  <img className="art" src={currentStory.poster_url} alt={currentStory.title} />
                )}
              </div>
              <p className="d-flex flex-wrap gap-2">
                <span className="chip">{currentStory.date_label}</span>
                <span className="chip">{currentStory.category}</span>
              </p>
              <h2 className="h3" id="np-t">
                {currentStory.title}
              </h2>
              <div className="npost-body">
                {currentStory.paragraphs.map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </div>
              <div className="d-flex flex-wrap gap-2 mt-3">
                {currentStory.movie_id && (
                  <Link
                    className="btn-x sun"
                    to={`/movie/${currentStory.movie_id}`}
                    onClick={closeStory}
                  >
                    About the film
                  </Link>
                )}
                <button
                  type="button"
                  className="btn-x"
                  onClick={() =>
                    setActiveIndex((prev) =>
                      prev === null ? 0 : (prev + 1) % news.length
                    )
                  }
                >
                  Next story
                </button>
              </div>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
};
