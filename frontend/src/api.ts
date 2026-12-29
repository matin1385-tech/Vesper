import type { AuthResponse, Movie, NewsItem, RecommendResponse, User } from './types';

const TOKEN_KEY = 'shafaq_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (!(options.body instanceof FormData) && options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, { ...options, headers });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;

  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getMovies: (q?: string) =>
    apiRequest<Movie[]>(q ? `/api/movies?q=${encodeURIComponent(q)}` : '/api/movies'),
  getMovie: (id: string) => apiRequest<Movie>(`/api/movies/${encodeURIComponent(id)}`),
  getNews: () => apiRequest<NewsItem[]>('/api/news'),
  getMe: () => apiRequest<User>('/api/auth/me'),
  login: (username: string, password: string) =>
    apiRequest<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  register: (username: string, email: string, password: string, password_confirm: string) =>
    apiRequest<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, email, password, password_confirm }),
    }),
  getWatchlist: () => apiRequest<Movie[]>('/api/watchlist'),
  addToWatchlist: (movieId: string) =>
    apiRequest<{ saved: boolean; created: boolean; title: string }>(
      `/api/watchlist/${encodeURIComponent(movieId)}`,
      { method: 'POST' }
    ),
  removeFromWatchlist: (movieId: string) =>
    apiRequest<{ saved: boolean; removed: boolean; title: string }>(
      `/api/watchlist/${encodeURIComponent(movieId)}`,
      { method: 'DELETE' }
    ),
  recommend: (query: string) =>
    apiRequest<RecommendResponse>('/api/recommend', {
      method: 'POST',
      body: JSON.stringify({ query }),
    }),
};

export function toYouTubeEmbedUrl(rawUrl: string | null | undefined, autoplay = false): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '');
    let videoId = '';

    if (host === 'youtu.be') {
      videoId = parsed.pathname.slice(1).split('/')[0] || '';
    } else if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname === '/watch') {
        videoId = parsed.searchParams.get('v') || '';
      } else if (parsed.pathname.startsWith('/shorts/')) {
        videoId = parsed.pathname.split('/')[2] || '';
      } else if (parsed.pathname.startsWith('/embed/')) {
        videoId = parsed.pathname.split('/')[2] || '';
      }
    }
    if (videoId) {
      return `https://www.youtube.com/embed/${videoId}${autoplay ? '?autoplay=1' : ''}`;
    }
  } catch {
    return '';
  }
  return rawUrl;
}
