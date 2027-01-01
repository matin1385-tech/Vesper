import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { useMovieDetailQuery, useMoviesQuery, usePlaybackQuery } from '../api/queries';
import { HlsPlayer, type PlayerSyncEvent } from '../components/HlsPlayer';
import { MovieCard } from '../components/MovieCard';
import { WatchPartyPanel } from '../components/WatchPartyPanel';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export const WatchPage: React.FC = () => {
  const { slug } = useParams<{ slug: string }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { showToast } = useToast();

  const episodeId = params.get('ep');
  const startSec = Number(params.get('t') || '0') || 0;

  const { data: movie } = useMovieDetailQuery(slug);
  const { data: allMovies = [] } = useMoviesQuery();

  const [outgoingSync, setOutgoingSync] = useState<PlayerSyncEvent | null>(null);
  const [remoteSync, setRemoteSync] = useState<PlayerSyncEvent | null>(null);
  const [uploading, setUploading] = useState(false);

  const episodes = movie?.episodes ?? [];
  const currentEpIndex = useMemo(() => {
    if (!episodeId || episodes.length === 0) return -1;
    return episodes.findIndex((e) => e.id === episodeId);
  }, [episodeId, episodes]);

  const currentEp = currentEpIndex >= 0 ? episodes[currentEpIndex] : episodes[0] ?? null;
  const currentSeason = currentEp?.season_number ?? 1;
  const seasons = useMemo(
    () => Array.from(new Set(episodes.map((e) => e.season_number))).sort((a, b) => a - b),
    [episodes]
  );
  const seasonEpisodes = useMemo(
    () => episodes.filter((e) => e.season_number === currentSeason),
    [episodes, currentSeason]
  );

  // Only request episode-specific playback when that episode actually has an HLS stream;
  // otherwise keep the series/season trailer stable instead of reloading on every episode click.
  const playbackEpId = currentEp?.has_hls ? currentEp.id : null;
  const { data: playback, refetch: refetchPlayback } = usePlaybackQuery(slug, playbackEpId);

  const nextEp =
    currentEpIndex >= 0 && currentEpIndex + 1 < episodes.length
      ? episodes[currentEpIndex + 1]
      : null;

  const watchNext = useMemo(() => {
    if (!movie) return allMovies.slice(0, 4);
    const sameGenre = allMovies.filter(
      (m) => m.id !== movie.id && m.genres.some((g) => movie.genres.includes(g))
    );
    const others = allMovies.filter((m) => m.id !== movie.id && !sameGenre.includes(m));
    return [...sameGenre, ...others].slice(0, 4);
  }, [allMovies, movie]);

  const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !slug) return;
    setUploading(true);
    try {
      await api.uploadVideo(slug, file, currentEp?.id ?? null);
      showToast('Raw video uploaded to MinIO! FFmpeg HLS transcoding started via RabbitMQ.');
      window.setTimeout(() => refetchPlayback(), 5000);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  if (!movie) {
    return (
      <div className="glass text-center p-5">
        <p className="mb-0">Loading screening…</p>
      </div>
    );
  }

  return (
    <section>
      <div className="row g-4">
        <div className="col-lg-8">
          <div className="glass p-3 p-md-4">
            <HlsPlayer
              movieId={movie.id}
              episodeId={currentEp?.id ?? null}
              title={currentEp ? `${movie.title} — ${currentEp.title}` : movie.title}
              posterUrl={movie.backdrop_url}
              playback={playback}
              initialTimeSec={startSec}
              externalSync={remoteSync}
              onLocalAction={(ev) => setOutgoingSync({ ...ev })}
            />

            <div className="d-flex justify-content-between align-items-center flex-wrap gap-3 mt-3">
              <div>
                <h1 className="h4 m-0">
                  {movie.title}
                  {currentEp && (
                    <span className="ms-2" style={{ color: 'var(--sun)', fontSize: '0.95rem' }}>
                      S{currentEp.season_number}·E{currentEp.episode_number} {currentEp.title}
                    </span>
                  )}
                </h1>
                <small style={{ opacity: 0.78 }}>
                  {movie.release_year} · {movie.genres.join(', ')}
                  {playback?.hls_url ? ' · Adaptive HLS (MinIO Presigned)' : ''}
                </small>
              </div>

              <div className="d-flex flex-wrap gap-2">
                {nextEp && (
                  <button
                    type="button"
                    className="btn-x sun"
                    onClick={() => navigate(`/watch/${movie.slug}?ep=${nextEp.id}`)}
                  >
                    Next Episode →
                  </button>
                )}
                <Link className="btn-x sea" to={`/movie/${movie.slug}`}>
                  Back to details
                </Link>
              </div>
            </div>

            {user && (
              <div className="mt-3 pt-3 border-top border-light border-opacity-10 d-flex flex-wrap align-items-center justify-content-between gap-2">
                <small style={{ opacity: 0.78 }}>
                  Pipeline status: <strong style={{ color: 'var(--sun)' }}>{playback?.media_status ?? movie.media_status}</strong>
                </small>
                <label className="btn-x btn-sm-x mb-0">
                  {uploading ? 'Uploading to MinIO…' : 'Upload MP4 for HLS Transcode'}
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime"
                    className="d-none"
                    disabled={uploading}
                    onChange={handleVideoUpload}
                  />
                </label>
              </div>
            )}
          </div>

          {movie.media_type === 'series' && episodes.length > 0 && (
            <div className="glass p-3 mt-4">
              <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                <h2 className="h6 m-0">
                  Season {currentSeason} · {seasonEpisodes.length} Episodes
                </h2>
                <div className="d-flex flex-wrap gap-2">
                  {seasons.map((s) => {
                    const firstInSeason = episodes.find((e) => e.season_number === s);
                    return (
                      <button
                        key={s}
                        type="button"
                        className={`chip chip-btn${s === currentSeason ? ' active' : ''}`}
                        onClick={() => {
                          if (firstInSeason) {
                            navigate(`/watch/${movie.slug}?ep=${firstInSeason.id}`);
                          }
                        }}
                      >
                        Season {s}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="d-flex flex-column gap-2">
                {seasonEpisodes.map((ep) => (
                  <div
                    key={ep.id}
                    className={`ep-row${currentEp?.id === ep.id ? ' active' : ''}`}
                  >
                    <div className="small">
                      <strong>
                        S{ep.season_number}·E{ep.episode_number} — {ep.title}
                      </strong>
                      {ep.has_hls && <span className="chip score ms-2">HLS</span>}
                    </div>
                    <Link
                      className="btn-x btn-sm-x sun"
                      to={`/watch/${movie.slug}?ep=${ep.id}`}
                    >
                      Play
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="col-lg-4">
          <WatchPartyPanel
            slug={movie.slug}
            outgoingAction={outgoingSync}
            onRemoteSync={(ev) => setRemoteSync({ ...ev })}
          />
        </div>
      </div>

      <h2 className="h4 mt-5 mb-3">Watch next</h2>
      <div className="cards">
        {watchNext.map((m) => (
          <MovieCard key={m.id} movie={m} />
        ))}
      </div>
    </section>
  );
};
