import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';
import { CatalogImporterModal } from './CatalogImporterModal';

export const Header: React.FC = () => {
  const { user, logout } = useAuth();
  const { lowMotion, lang, toggleLowMotion, toggleLang } = usePreferences();
  const [open, setOpen] = useState(false);
  const [importerOpen, setImporterOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  const handleLogout = () => {
    setOpen(false);
    logout();
    navigate('/');
  };

  return (
    <header
      style={{ position: 'relative', zIndex: 20 }}
      className="container py-3 d-flex justify-content-between align-items-center gap-2"
    >
      <Link className="brand" to="/">
        <span className="mark" />
        Vesper
      </Link>

      <div className="d-flex align-items-center gap-2">
        <button
          type="button"
          className="btn-x btn-sm-x"
          title="Import free posters, trailers & movies from TVmaze, KinoCheck & Internet Archive"
          onClick={() => setImporterOpen(true)}
        >
          {lang === 'fa' ? '⬇ همگام‌سازی' : '⬇ Import'}
        </button>

        <button
          type="button"
          className={`btn-x btn-sm-x${lowMotion ? ' sun' : ''}`}
          title="Toggle Low Motion / Performance Mode"
          aria-pressed={lowMotion}
          onClick={toggleLowMotion}
        >
          {lowMotion ? '⚡ Eco ON' : '✦ Motion'}
        </button>

        <button
          type="button"
          className="btn-x btn-sm-x"
          title="Toggle LTR / RTL direction"
          onClick={toggleLang}
        >
          {lang === 'fa' ? 'FA · RTL' : 'EN · LTR'}
        </button>

        <div className="position-relative" ref={menuRef}>
          <button
            type="button"
            className="btn-x who"
            aria-label="Account"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <svg viewBox="0 0 24 24">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21c1-9 15-9 16 0" />
            </svg>
          </button>

          {open && (
            <div className="account-menu glass p-2">
              {user ? (
                <>
                  <div className="px-3 py-2 small" style={{ opacity: 0.85 }}>
                    Signed in as <strong style={{ color: 'var(--sun)' }}>{user.username}</strong>
                  </div>
                  <hr className="my-1 border-light border-opacity-25" />
                  <Link className="dropdown-item" to="/watchlist" onClick={() => setOpen(false)}>
                    Watchlist
                  </Link>
                  <button type="button" className="dropdown-item" onClick={handleLogout}>
                    Logout
                  </button>
                </>
              ) : (
                <>
                  <Link className="dropdown-item" to="/login" onClick={() => setOpen(false)}>
                    Login
                  </Link>
                  <Link className="dropdown-item" to="/register" onClick={() => setOpen(false)}>
                    Register
                  </Link>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      <CatalogImporterModal open={importerOpen} onClose={() => setImporterOpen(false)} />
    </header>
  );
};
