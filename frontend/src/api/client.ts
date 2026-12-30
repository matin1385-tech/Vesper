import type {
  AssistantMovie,
  AuthResponse,
  ContinueWatchingItem,
  EnrichTrailersResult,
  DiscoverCatalogResponse,
  DiscoverParams,
  ImportSourceInfo,
  ImportSyncResult,
  Movie,
  MovieFilters,
  NewsItem,
  PlaybackInfo,
  ReviewItem,
  User,
  UserPreferences,
} from '../types';

const TOKEN_KEY = 'vesper_v3_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

function makeRequestId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'X-Request-ID': makeRequestId(),
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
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
  getMovies: (filters?: MovieFilters) => {
    const sp = new URLSearchParams();
    if (filters?.q?.trim()) sp.set('q', filters.q.trim());
    if (filters?.genre && filters.genre !== 'all') sp.set('genre', filters.genre);
    if (filters?.media_type && filters.media_type !== 'all') sp.set('media_type', filters.media_type);
    if (filters?.year_min) sp.set('year_min', filters.year_min);
    if (filters?.rating_min) sp.set('rating_min', filters.rating_min);
    if (filters?.sort && filters.sort !== 'featured') sp.set('sort', filters.sort);
    const qs = sp.toString();
    return apiRequest<Movie[]>(qs ? `/api/movies?${qs}` : '/api/movies');
  },
  getMovie: (slug: string) => apiRequest<Movie>(`/api/movies/${encodeURIComponent(slug)}`),
  getPlayback: (slug: string, episodeId?: string | null) => {
    const qs = episodeId ? `?episode_id=${encodeURIComponent(episodeId)}` : '';
    return apiRequest<PlaybackInfo>(`/api/stream/playback/${encodeURIComponent(slug)}${qs}`);
  },
  uploadVideo: (slug: string, file: File, episodeId?: string | null) => {
    const fd = new FormData();
    fd.append('video', file);
    const qs = episodeId ? `?episode_id=${encodeURIComponent(episodeId)}` : '';
    return apiRequest<{ job_id: string; media_status: string }>(
      `/api/media/upload/${encodeURIComponent(slug)}${qs}`,
      { method: 'POST', body: fd }
    );
  },
  getContinueWatching: () => apiRequest<ContinueWatchingItem[]>('/api/watch-progress/continue'),
  sendWatchProgress: (payload: {
    movie_id: string;
    episode_id?: string | null;
    position_sec: number;
    duration_sec: number;
  }) =>
    apiRequest<{ queued: boolean; percent: number }>('/api/watch-progress', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getReviews: (slug: string) => apiRequest<ReviewItem[]>(`/api/movies/${encodeURIComponent(slug)}/reviews`),
  upsertReview: (slug: string, rating: number, body: string) =>
    apiRequest<ReviewItem>(`/api/movies/${encodeURIComponent(slug)}/reviews`, {
      method: 'POST',
      body: JSON.stringify({ rating, body }),
    }),
  getNews: () => apiRequest<NewsItem[]>('/api/news'),
  getMe: () => apiRequest<User>('/api/auth/me'),
  updatePreferences: (prefs: Partial<UserPreferences>) =>
    apiRequest<UserPreferences>('/api/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify(prefs),
    }),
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
    apiRequest<{ saved: boolean; title: string }>(`/api/watchlist/${encodeURIComponent(movieId)}`, {
      method: 'POST',
    }),
  removeFromWatchlist: (movieId: string) =>
    apiRequest<{ saved: boolean }>(`/api/watchlist/${encodeURIComponent(movieId)}`, {
      method: 'DELETE',
    }),
  getImportSources: () => apiRequest<{ sources: ImportSourceInfo[] }>('/api/import/sources'),
  syncCatalog: (payload: {
    source: 'all' | 'tvmaze' | 'kinocheck' | 'archive' | 'tmdb';
    query?: string;
    limit?: number;
    ingest_video?: boolean;
    lang?: string;
  }) =>
    apiRequest<ImportSyncResult>('/api/import/sync', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  enrichTrailers: (limit = 10) =>
    apiRequest<EnrichTrailersResult>('/api/import/enrich-trailers', {
      method: 'POST',
      body: JSON.stringify({ limit }),
    }),
  getDiscoverCatalog: (params?: DiscoverParams) => {
    const qs = new URLSearchParams();
    if (params?.media_type) qs.set('media_type', params.media_type);
    if (params?.feed) qs.set('feed', params.feed);
    if (params?.genre && params.genre !== 'all') qs.set('genre', params.genre);
    if (params?.search?.trim()) qs.set('search', params.search.trim());
    if (params?.skip) qs.set('skip', String(params.skip));
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<DiscoverCatalogResponse>(`/api/discover${suffix}`);
  },
};

export async function streamAssistant(
  query: string,
  callbacks: {
    onToken: (text: string) => void;
    onMovies: (movies: AssistantMovie[]) => void;
    onDone?: () => void;
  }
) {
  const res = await fetch('/api/assistant/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Request-ID': makeRequestId(),
    },
    body: JSON.stringify({ query }),
  });
  if (!res.ok || !res.body) {
    throw new Error('Assistant stream unavailable');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = 'message';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        currentEvent = 'message';
        continue;
      }
      if (line.startsWith('event:')) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        const dataStr = line.slice(5).trim();
        if (!dataStr) continue;
        try {
          const parsed = JSON.parse(dataStr);
          if (currentEvent === 'token' && parsed.text) callbacks.onToken(parsed.text);
          else if (currentEvent === 'movies' && Array.isArray(parsed.movies)) callbacks.onMovies(parsed.movies);
          else if (currentEvent === 'done') callbacks.onDone?.();
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }
  }
}

export function toThumbUrl(url: string | null | undefined): string {
  if (!url) return '';
  return url.replace('/poster/medium/', '/poster/small/');
}

export function toYouTubeEmbedUrl(rawUrl: string | null | undefined, autoplay = false): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '');
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = parsed.pathname.slice(1).split('/')[0] || '';
    } else if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname === '/watch') videoId = parsed.searchParams.get('v') || '';
      else if (parsed.pathname.startsWith('/shorts/')) videoId = parsed.pathname.split('/')[2] || '';
      else if (parsed.pathname.startsWith('/embed/')) videoId = parsed.pathname.split('/')[2] || '';
    }
    if (videoId) {
      return `https://www.youtube.com/embed/${videoId}${autoplay ? '?autoplay=1&rel=0' : '?rel=0'}`;
    }
  } catch {
    return '';
  }
  return rawUrl;
}

/**
 * Converts a trailer URL (YouTube or Archive.org embed) into a muted, autoplaying,
 * looping hover-preview embed URL for the Screening Room cards.
 */
export function toTrailerPreviewUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '');
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = parsed.pathname.slice(1).split('/')[0] || '';
    } else if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname === '/watch') videoId = parsed.searchParams.get('v') || '';
      else if (parsed.pathname.startsWith('/shorts/')) videoId = parsed.pathname.split('/')[2] || '';
      else if (parsed.pathname.startsWith('/embed/')) videoId = parsed.pathname.split('/')[2] || '';
    }
    if (videoId) {
      return `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1&controls=0&modestbranding=1&rel=0&playsinline=1&loop=1&playlist=${videoId}`;
    }
    if (host.endsWith('archive.org')) {
      const sep = rawUrl.includes('?') ? '&' : '?';
      return `${rawUrl}${sep}autoplay=1&mute=1`;
    }
  } catch {
    return '';
  }
  return rawUrl;
}
