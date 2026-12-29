import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getStoredToken, setStoredToken } from '../api';
import type { Movie, NewsItem, User } from '../types';

interface AppContextValue {
  user: User | null;
  movies: Movie[];
  news: NewsItem[];
  watchlistIds: Set<string>;
  loadingMovies: boolean;
  toastMessage: string | null;
  chatOpen: boolean;
  setChatOpen: React.Dispatch<React.SetStateAction<boolean>>;
  showToast: (msg: string) => void;
  clearToast: () => void;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, email: string, password: string, passwordConfirm: string) => Promise<void>;
  logout: () => void;
  toggleWatchlist: (movie: Movie) => Promise<boolean>;
  removeFromWatchlist: (movieId: string, title?: string) => Promise<void>;
  refreshMovies: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [movies, setMovies] = useState<Movie[]>([]);
  const [news, setNews] = useState<NewsItem[]>([]);
  const [watchlistIds, setWatchlistIds] = useState<Set<string>>(new Set());
  const [loadingMovies, setLoadingMovies] = useState(true);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  const clearToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const id = window.setTimeout(() => setToastMessage(null), 3600);
    return () => window.clearTimeout(id);
  }, [toastMessage]);

  const refreshMovies = useCallback(async () => {
    try {
      setLoadingMovies(true);
      const list = await api.getMovies();
      setMovies(list);
      const ids = new Set<string>();
      list.forEach((m) => {
        if (m.in_watchlist) ids.add(m.id);
      });
      if (getStoredToken()) {
        setWatchlistIds(ids);
      }
    } catch {
      // Keep existing movies if transient network error
    } finally {
      setLoadingMovies(false);
    }
  }, []);

  useEffect(() => {
    const init = async () => {
      if (getStoredToken()) {
        try {
          const me = await api.getMe();
          setUser(me);
        } catch {
          setStoredToken(null);
          setUser(null);
        }
      }
      await refreshMovies();
      try {
        const stories = await api.getNews();
        setNews(stories);
      } catch {
        setNews([]);
      }
    };
    init();
  }, [refreshMovies]);

  const login = useCallback(
    async (username: string, password: string) => {
      const res = await api.login(username, password);
      setStoredToken(res.token);
      setUser(res.user);
      await refreshMovies();
      showToast(`Welcome back, ${res.user.username}.`);
    },
    [refreshMovies, showToast]
  );

  const register = useCallback(
    async (username: string, email: string, password: string, passwordConfirm: string) => {
      const res = await api.register(username, email, password, passwordConfirm);
      setStoredToken(res.token);
      setUser(res.user);
      await refreshMovies();
      showToast(`Welcome to Shafaq, ${res.user.username}.`);
    },
    [refreshMovies, showToast]
  );

  const logout = useCallback(() => {
    setStoredToken(null);
    setUser(null);
    setWatchlistIds(new Set());
    showToast("You're logged out.");
  }, [showToast]);

  const toggleWatchlist = useCallback(
    async (movie: Movie): Promise<boolean> => {
      if (!user) {
        showToast('Log in to save films.');
        return false;
      }
      const alreadySaved = watchlistIds.has(movie.id);
      if (alreadySaved) {
        await api.removeFromWatchlist(movie.id);
        setWatchlistIds((prev) => {
          const next = new Set(prev);
          next.delete(movie.id);
          return next;
        });
        showToast(`Removed "${movie.title}" from your watchlist.`);
        return false;
      } else {
        await api.addToWatchlist(movie.id);
        setWatchlistIds((prev) => {
          const next = new Set(prev);
          next.add(movie.id);
          return next;
        });
        showToast(`Added "${movie.title}" to your watchlist.`);
        return true;
      }
    },
    [user, watchlistIds, showToast]
  );

  const removeFromWatchlist = useCallback(
    async (movieId: string, title?: string) => {
      if (!user) return;
      await api.removeFromWatchlist(movieId);
      setWatchlistIds((prev) => {
        const next = new Set(prev);
        next.delete(movieId);
        return next;
      });
      showToast(title ? `Removed "${title}" from your watchlist.` : 'Removed from your watchlist.');
    },
    [user, showToast]
  );

  return (
    <AppContext.Provider
      value={{
        user,
        movies,
        news,
        watchlistIds,
        loadingMovies,
        toastMessage,
        chatOpen,
        setChatOpen,
        showToast,
        clearToast,
        login,
        register,
        logout,
        toggleWatchlist,
        removeFromWatchlist,
        refreshMovies,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
