import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { BottomDock } from './components/BottomDock';
import { CinemaCanvas } from './components/CinemaCanvas';
import { FilmAssistant } from './components/FilmAssistant';
import { Header } from './components/Header';
import { AuthProvider } from './context/AuthContext';
import { PreferencesProvider, usePreferences } from './context/PreferencesContext';
import { ToastProvider } from './context/ToastContext';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { MovieDetailPage } from './pages/MovieDetailPage';
import { NewsPage } from './pages/NewsPage';
import { RegisterPage } from './pages/RegisterPage';
import { ScreeningRoomPage } from './pages/ScreeningRoomPage';
import { WatchlistPage } from './pages/WatchlistPage';
import { WatchPage } from './pages/WatchPage';

const Shell: React.FC = () => {
  const location = useLocation();
  const { setChatOpen } = usePreferences();

  useEffect(() => {
    window.scrollTo(0, 0);
    setChatOpen(false);
  }, [location.pathname, setChatOpen]);

  return (
    <>
      <CinemaCanvas />
      <Header />

      <main className="container">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/movie/:slug" element={<MovieDetailPage />} />
          <Route path="/watch/:slug" element={<WatchPage />} />
          <Route path="/screening-room" element={<ScreeningRoomPage />} />
          <Route path="/news" element={<NewsPage />} />
          <Route path="/watchlist" element={<WatchlistPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      <FilmAssistant />
      <BottomDock />
    </>
  );
};

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <PreferencesProvider>
            <Shell />
          </PreferencesProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
};

export default App;
