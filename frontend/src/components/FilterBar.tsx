import React from 'react';
import type { MovieFilters } from '../types';

interface FilterBarProps {
  filters: MovieFilters;
  genres: string[];
  onChange: (next: MovieFilters) => void;
}

export const FilterBar: React.FC<FilterBarProps> = ({ filters, genres, onChange }) => {
  const update = (patch: Partial<MovieFilters>) => onChange({ ...filters, ...patch });

  return (
    <div className="glass p-3 mb-4">
      <div className="row g-2 align-items-center">
        <div className="col-md-4">
          <input
            className="form-control"
            type="search"
            placeholder="Search title, genre, actor, director…"
            aria-label="Search films and series"
            value={filters.q ?? ''}
            onChange={(e) => update({ q: e.target.value })}
          />
        </div>

        <div className="col-6 col-md-2">
          <select
            className="form-select"
            aria-label="Filter by genre"
            value={filters.genre ?? 'all'}
            onChange={(e) => update({ genre: e.target.value })}
          >
            <option value="all">All genres</option>
            {genres.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>

        <div className="col-6 col-md-2">
          <select
            className="form-select"
            aria-label="Minimum year"
            value={filters.year_min ?? ''}
            onChange={(e) => update({ year_min: e.target.value })}
          >
            <option value="">Any year</option>
            <option value="2020">2020+</option>
            <option value="2010">2010+</option>
            <option value="2000">2000+</option>
            <option value="1990">1990+</option>
          </select>
        </div>

        <div className="col-6 col-md-2">
          <select
            className="form-select"
            aria-label="Minimum rating"
            value={filters.rating_min ?? ''}
            onChange={(e) => update({ rating_min: e.target.value })}
          >
            <option value="">Any IMDb</option>
            <option value="8.5">★ 8.5+</option>
            <option value="8.0">★ 8.0+</option>
            <option value="7.5">★ 7.5+</option>
          </select>
        </div>

        <div className="col-6 col-md-2">
          <select
            className="form-select"
            aria-label="Sort titles"
            value={filters.sort ?? 'featured'}
            onChange={(e) => update({ sort: e.target.value as MovieFilters['sort'] })}
          >
            <option value="featured">Featured</option>
            <option value="rating">Top Rated</option>
            <option value="year">Newest</option>
            <option value="title">A – Z</option>
          </select>
        </div>
      </div>

      <div className="d-flex flex-wrap gap-2 mt-3 align-items-center">
        {(['all', 'movie', 'series'] as const).map((mt) => (
          <button
            key={mt}
            type="button"
            className={`chip chip-btn${(filters.media_type ?? 'all') === mt ? ' active' : ''}`}
            onClick={() => update({ media_type: mt })}
          >
            {mt === 'all' ? 'All Titles' : mt === 'movie' ? 'Movies' : 'Series'}
          </button>
        ))}

        {(filters.q ||
          (filters.genre && filters.genre !== 'all') ||
          (filters.media_type && filters.media_type !== 'all') ||
          filters.year_min ||
          filters.rating_min) && (
          <button
            type="button"
            className="chip chip-btn"
            onClick={() =>
              onChange({ q: '', genre: 'all', media_type: 'all', year_min: '', rating_min: '', sort: 'featured' })
            }
          >
            Reset filters ✕
          </button>
        )}
      </div>
    </div>
  );
};
