import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useReviewsQuery, useUpsertReviewMutation } from '../api/queries';
import { useAuth } from '../context/AuthContext';

export const ReviewSection: React.FC<{ slug: string }> = ({ slug }) => {
  const { user } = useAuth();
  const { data: reviews = [] } = useReviewsQuery(slug);
  const mutation = useUpsertReviewMutation(slug);
  const [rating, setRating] = useState(9);
  const [body, setBody] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (body.trim().length < 3) return;
    mutation.mutate(
      { rating, body },
      {
        onSuccess: () => setBody(''),
      }
    );
  };

  return (
    <section className="glass p-4 mt-4">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h2 className="h5 m-0">Community Reviews ({reviews.length})</h2>
      </div>

      {user ? (
        <form onSubmit={handleSubmit} className="mb-4">
          <div className="row g-2 mb-2">
            <div className="col-sm-3">
              <select
                className="form-select"
                aria-label="Your rating"
                value={rating}
                onChange={(e) => setRating(Number(e.target.value))}
              >
                {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    ★ {n}/10
                  </option>
                ))}
              </select>
            </div>
            <div className="col-sm-9">
              <input
                className="form-control"
                placeholder="Share your thoughts after dusk…"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                required
              />
            </div>
          </div>
          <button type="submit" className="btn-x sun btn-sm-x" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving…' : 'Post Review'}
          </button>
        </form>
      ) : (
        <p className="small mb-3" style={{ opacity: 0.8 }}>
          <Link to={`/login?next=/movie/${slug}`}>Login</Link> to leave a review.
        </p>
      )}

      {reviews.length === 0 ? (
        <p className="small mb-0" style={{ opacity: 0.72 }}>
          No reviews yet. Be the first to rate this title.
        </p>
      ) : (
        <div className="d-flex flex-column gap-2">
          {reviews.map((r) => (
            <div key={r.id} className="ep-row flex-column align-items-start gap-1">
              <div className="d-flex justify-content-between w-100 align-items-center">
                <strong>{r.username}</strong>
                <span className="chip score">★ {r.rating}/10</span>
              </div>
              <p className="mb-0 small" style={{ opacity: 0.9 }}>
                {r.body}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
