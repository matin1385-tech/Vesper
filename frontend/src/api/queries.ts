import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { DiscoverParams, Movie, MovieFilters } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export function useMoviesQuery(filters?: MovieFilters) {
  return useQuery({
    queryKey: ['movies', filters ?? {}],
    queryFn: () => api.getMovies(filters),
    staleTime: 30_000,
  });
}

export function useDiscoverCatalogQuery(params: DiscoverParams, enabled = true) {
  return useQuery({
    queryKey: ['discover', params],
    queryFn: () => api.getDiscoverCatalog(params),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useMovieDetailQuery(slug: string | undefined) {
  return useQuery({
    queryKey: ['movie', slug],
    queryFn: () => api.getMovie(slug!),
    enabled: Boolean(slug),
    staleTime: 20_000,
  });
}

export function usePlaybackQuery(slug: string | undefined, episodeId?: string | null) {
  return useQuery({
    queryKey: ['playback', slug, episodeId ?? null],
    queryFn: () => api.getPlayback(slug!, episodeId),
    enabled: Boolean(slug),
    staleTime: 60_000,
  });
}

export function useWatchlistQuery() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['watchlist'],
    queryFn: api.getWatchlist,
    enabled: Boolean(user),
    staleTime: 20_000,
  });
}

export function useContinueWatchingQuery() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['continue-watching'],
    queryFn: api.getContinueWatching,
    enabled: Boolean(user),
    staleTime: 15_000,
  });
}

export function useNewsQuery() {
  return useQuery({
    queryKey: ['news'],
    queryFn: api.getNews,
    staleTime: 60_000,
  });
}

export function useReviewsQuery(slug: string | undefined) {
  return useQuery({
    queryKey: ['reviews', slug],
    queryFn: () => api.getReviews(slug!),
    enabled: Boolean(slug),
  });
}

/**
 * Optimistic UI mutation for Watchlist toggles:
 * Immediately flips in_watchlist across all cached movie lists, movie details, and watchlist,
 * rolling back automatically if the API request fails.
 */
export function useToggleWatchlistMutation() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { showToast } = useToast();

  return useMutation({
    mutationFn: async ({ movie, nextSaved }: { movie: Movie; nextSaved: boolean }) => {
      if (!user) throw new Error('Log in to save films.');
      if (nextSaved) {
        await api.addToWatchlist(movie.id);
      } else {
        await api.removeFromWatchlist(movie.id);
      }
      return { movie, nextSaved };
    },
    onMutate: async ({ movie, nextSaved }) => {
      if (!user) {
        showToast('Log in to save films.');
        return;
      }
      await queryClient.cancelQueries({ queryKey: ['watchlist'] });
      await queryClient.cancelQueries({ queryKey: ['movies'] });
      await queryClient.cancelQueries({ queryKey: ['movie', movie.slug] });

      const prevWatchlist = queryClient.getQueryData<Movie[]>(['watchlist']);
      const prevDetail = queryClient.getQueryData<Movie>(['movie', movie.slug]);
      const prevMoviesSnapshots = queryClient.getQueriesData<Movie[]>({ queryKey: ['movies'] });

      // Optimistically update watchlist
      queryClient.setQueryData<Movie[]>(['watchlist'], (old = []) => {
        if (nextSaved) {
          return old.some((m) => m.id === movie.id) ? old : [{ ...movie, in_watchlist: true }, ...old];
        }
        return old.filter((m) => m.id !== movie.id);
      });

      // Optimistically update movie detail
      queryClient.setQueryData<Movie>(['movie', movie.slug], (old) =>
        old ? { ...old, in_watchlist: nextSaved } : old
      );

      // Optimistically update all movies queries
      queryClient.setQueriesData<Movie[]>({ queryKey: ['movies'] }, (old) =>
        old ? old.map((m) => (m.id === movie.id ? { ...m, in_watchlist: nextSaved } : m)) : old
      );

      showToast(
        nextSaved ? `Added "${movie.title}" to your watchlist.` : `Removed "${movie.title}" from your watchlist.`
      );

      return { prevWatchlist, prevDetail, prevMoviesSnapshots };
    },
    onError: (err, { movie }, ctx) => {
      if (ctx?.prevWatchlist !== undefined) {
        queryClient.setQueryData(['watchlist'], ctx.prevWatchlist);
      }
      if (ctx?.prevDetail !== undefined) {
        queryClient.setQueryData(['movie', movie.slug], ctx.prevDetail);
      }
      ctx?.prevMoviesSnapshots?.forEach(([key, data]) => {
        queryClient.setQueryData(key, data);
      });
      showToast(err instanceof Error ? err.message : 'Could not update watchlist.');
    },
    onSettled: (_data, _err, { movie }) => {
      queryClient.invalidateQueries({ queryKey: ['watchlist'] });
      queryClient.invalidateQueries({ queryKey: ['movie', movie.slug] });
    },
  });
}

export function useUpsertReviewMutation(slug: string) {
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  return useMutation({
    mutationFn: ({ rating, body }: { rating: number; body: string }) =>
      api.upsertReview(slug, rating, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reviews', slug] });
      showToast('Review saved.');
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : 'Failed to save review.');
    },
  });
}
