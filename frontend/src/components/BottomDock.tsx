import React from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';

export const BottomDock: React.FC = () => {
  const { user } = useAuth();
  const { chatOpen, setChatOpen } = usePreferences();

  return (
    <nav className="dock glass" aria-label="Main">
      <NavLink to="/" end className={({ isActive }) => (isActive ? 'active' : '')}>
        <svg viewBox="0 0 24 24">
          <path d="M3 11l9-8 9 8v10h-6v-6H9v6H3z" />
        </svg>
        Home
      </NavLink>

      <NavLink to="/news" className={({ isActive }) => (isActive ? 'active' : '')}>
        <svg viewBox="0 0 24 24">
          <path d="M4 4h16v16H4zM8 9h8M8 13h8M8 17h5" />
        </svg>
        News
      </NavLink>

      <NavLink to="/screening-room" className={({ isActive }) => (isActive ? 'active' : '')}>
        <svg viewBox="0 0 24 24">
          <path d="M4 9h16v11H4zM4 9l2-5 4 1-2 4M10 5l4 1-2 4M14 6l4 1-2 4" />
        </svg>
        Screening
      </NavLink>

      <button
        type="button"
        className={chatOpen ? 'active' : ''}
        onClick={() => setChatOpen((o) => !o)}
      >
        <svg viewBox="0 0 24 24">
          <path d="M4 5h16v11H9l-5 4z" />
          <path d="M8 10h.01M12 10h.01M16 10h.01" />
        </svg>
        Suggest
      </button>

      {user && (
        <NavLink to="/watchlist" className={({ isActive }) => (isActive ? 'active' : '')}>
          <svg viewBox="0 0 24 24">
            <path d="M6 3h12v18l-6-4-6 4z" />
          </svg>
          Watchlist
        </NavLink>
      )}
    </nav>
  );
};
