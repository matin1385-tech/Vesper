export interface Movie {
  id: string;
  title: string;
  description: string;
  year: number;
  genre: string;
  poster_url: string | null;
  trailer_url: string | null;
  video_url: string | null;
  imdb_rating: number | null;
  actors: string[];
  directors: string[];
  featured: boolean;
  in_watchlist?: boolean | null;
}

export interface NewsItem {
  id: string;
  title: string;
  date_label: string;
  category: string;
  movie_id: string | null;
  movie_title: string | null;
  poster_url: string | null;
  paragraphs: string[];
}

export interface User {
  id: string;
  username: string;
  email: string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface RecommendMovie {
  id: string;
  title: string;
  year: number;
  genre: string;
  imdb_rating: number | null;
  poster_url: string | null;
  reason?: string | null;
}

export interface RecommendResponse {
  reply: string;
  movies: RecommendMovie[];
}
