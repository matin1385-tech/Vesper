import React, { useEffect } from 'react';
import { toYouTubeEmbedUrl } from '../api/client';

interface TrailerModalProps {
  open: boolean;
  title: string;
  trailerUrl: string | null;
  onClose: () => void;
}

export const TrailerModal: React.FC<TrailerModalProps> = ({ open, title, trailerUrl, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !trailerUrl) return null;

  return (
    <div
      className="trailer-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} Trailer`}
      onClick={onClose}
    >
      <div className="trailer-box glass p-3" onClick={(e) => e.stopPropagation()}>
        <div className="d-flex justify-content-between align-items-center mb-2 px-1">
          <h2 className="h5 m-0">{title} — Trailer</h2>
          <button type="button" className="btn-close" aria-label="Close" onClick={onClose} />
        </div>
        <div className="ratio ratio-16x9 screen">
          <iframe
            src={toYouTubeEmbedUrl(trailerUrl, true)}
            title={`${title} Trailer`}
            allow="autoplay; encrypted-media; fullscreen"
            allowFullScreen
          />
        </div>
      </div>
    </div>
  );
};
