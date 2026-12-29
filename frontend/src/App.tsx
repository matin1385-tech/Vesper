import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { BottomDock } from './components/BottomDock';
import { CinemaCanvas } from './components/CinemaCanvas';
import { FilmAssistant } from './components/FilmAssistant';
import { Header } from './components/Header';
import { ToastBar } from './components/ToastBar';
import { AppProvider, useApp } from './context/AppContext';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { MovieDetailPage } from './pages/MovieDetailPage';
import { MoviesRoomPage } from './pages/MoviesRoomPage';
import { NewsPage } from './pages/NewsPage';
import { RegisterPage } from './pages/RegisterPage';
import { WatchlistPage } from './pages/WatchlistPage';
import { WatchPage } from './pages/WatchPage';

const Shell: React.FC = () => {
  const location = useLocation();
  const { setChatOpen } = useApp();

  useEffect(() => {
    window.scrollTo(0, 0);
    setChatOpen(false);
  }, [location.pathname, setChatOpen]);

  return (
    <>
      <CinemaCanvas />
      <Header />
      <ToastBar />

      <main className="container">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/movies" element={<MoviesRoomPage />} />
          <Route path="/movie/:id" element={<MovieDetailPage />} />
          <Route path="/movie/:id/watch" element={<WatchPage />} />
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
      <AppProvider>
        <Shell />
      </AppProvider>
    </BrowserRouter>
  );
};

export default App;
