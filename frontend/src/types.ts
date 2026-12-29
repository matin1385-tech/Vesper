export interface Episode {
  id: string;
  movie_id: string;
  season_number: number;
  episode_number: number;
  title: string;
  description: string;
  duration_sec: number;
  still_url: string | null;
  preview_clip_url: string | null;
  media_status: 'pending' | 'processing' | 'ready' | 'failed';
  has_hls: boolean;
}

export interface Movie {
  id: string;
  slug: string;
  title: string;
  media_type: 'movie' | 'series';
  description: string;
  release_year: number;
  genres: string[];
  rating: number | null;
  duration_sec: number | null;
  poster_url: string | null;
  backdrop_url: string | null;
  trailer_url: string | null;
  preview_clip_url: string | null;
  media_status: 'pending' | 'processing' | 'ready' | 'failed';
  has_hls: boolean;
  actors: string[];
  directors: string[];
  seasons_count: number;
  featured: boolean;
  in_watchlist?: boolean | null;
  episodes?: Episode[] | null;
}

export interface ContinueWatchingItem {
  movie: Movie;
  episode: Episode | null;
  position_sec: number;
  duration_sec: number;
  percent: number;
  updated_at: string;
}

export interface PlaybackInfo {
  media_id: string;
  media_status: string;
  hls_url: string | null;
  preview_clip_url: string | null;
  key_url: string | null;
  trailer_url: string | null;
  expires_in_sec: number;
}

export interface ReviewItem {
  id: string;
  username: string;
  rating: number;
  body: string;
  created_at: string;
}

export interface NewsItem {
  id: string;
  slug: string;
  title: string;
  date_label: string;
  category: string;
  movie_id: string | null;
  movie_slug: string | null;
  poster_url: string | null;
  paragraphs: string[];
}

export interface UserPreferences {
  low_motion: boolean;
  lang: 'en' | 'fa';
}

export interface User {
  id: string;
  username: string;
  email: string;
  role: string;
  preferences: UserPreferences;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface AssistantMovie {
  id: string;
  slug: string;
  title: string;
  media_type: string;
  release_year: number;
  genres: string[];
  rating: number | null;
  poster_url: string | null;
}

export interface MovieFilters {
  q?: string;
  genre?: string;
  media_type?: 'all' | 'movie' | 'series';
  year_min?: string;
  rating_min?: string;
  sort?: 'featured' | 'rating' | 'year' | 'title';
}

export interface ImportSourceInfo {
  id: 'tvmaze' | 'kinocheck' | 'archive' | 'tmdb';
  name: string;
  kind: string;
  requires_key: boolean;
  configured: boolean;
}

export interface ImportSyncResult {
  source: string;
  imported_count: number;
  updated_count: number;
  episodes_added: number;
  transcode_queued: number;
  imported: Array<{
    title: string;
    slug: string;
    media_type: string;
    source: string;
  }>;
  errors: string[];
}

export interface EnrichTrailersResult {
  checked: number;
  enriched_count: number;
  enriched: Array<{
    slug: string;
    title: string;
    fields: string[];
  }>;
}

export interface DiscoverParams {
  media_type?: 'all' | 'movie' | 'series';
  feed?: 'top' | 'imdbRating' | 'year';
  genre?: string;
  search?: string;
  skip?: number;
  limit?: number;
}

export interface DiscoverCatalogResponse {
  source: string;
  media_type: 'all' | 'movie' | 'series';
  feed: 'top' | 'imdbRating' | 'year';
  genre: string | null;
  search: string | null;
  skip: number;
  count: number;
  has_more: boolean;
  cached: boolean;
  items: Movie[];
}
