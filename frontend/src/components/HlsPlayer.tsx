import React, { useEffect, useRef } from 'react';
import Hls from 'hls.js';
import { api, getStoredToken, toYouTubeEmbedUrl } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type { PlaybackInfo } from '../types';

export interface PlayerSyncEvent {
  action: 'play' | 'pause' | 'seek';
  position: number;
}

interface HlsPlayerProps {
  movieId: string;
  episodeId?: string | null;
  title: string;
  posterUrl: string | null;
  playback: PlaybackInfo | undefined;
  initialTimeSec?: number;
  externalSync?: PlayerSyncEvent | null;
  onLocalAction?: (ev: PlayerSyncEvent) => void;
}

export const HlsPlayer: React.FC<HlsPlayerProps> = ({
  movieId,
  episodeId,
  title,
  posterUrl,
  playback,
  initialTimeSec = 0,
  externalSync,
  onLocalAction,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const suppressSyncRef = useRef(false);
  const { user } = useAuth();

  // Initialize hls.js directly against short-lived MinIO Presigned URL (with JWT header for /api/stream/key/*)
  useEffect(() => {
    const video = videoRef.current;
    const hlsUrl = playback?.hls_url;
    if (!video || !hlsUrl) return;

    let hls: Hls | null = null;
    const token = getStoredToken();

    if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        xhrSetup: (xhr, url) => {
          if (token && url.includes('/api/stream/key/')) {
            xhr.setRequestHeader('Authorization', `Bearer ${token}`);
          }
        },
      });
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (initialTimeSec > 0) {
          video.currentTime = initialTimeSec;
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = hlsUrl;
      if (initialTimeSec > 0) video.currentTime = initialTimeSec;
    }

    return () => {
      hls?.destroy();
    };
  }, [playback?.hls_url, initialTimeSec]);

  // Apply remote Watch Party sync events
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !externalSync) return;
    suppressSyncRef.current = true;
    if (Math.abs(video.currentTime - externalSync.position) > 1.2) {
      video.currentTime = externalSync.position;
    }
    if (externalSync.action === 'play') {
      video.play().catch(() => {});
    } else if (externalSync.action === 'pause') {
      video.pause();
    }
    const timer = window.setTimeout(() => {
      suppressSyncRef.current = false;
    }, 300);
    return () => window.clearTimeout(timer);
  }, [externalSync]);

  // Send playback timestamp heartbeat every 15 seconds -> Rust -> RabbitMQ -> Python batch worker
  useEffect(() => {
    if (!user || !playback?.hls_url) return;

    const sendHeartbeat = () => {
      const video = videoRef.current;
      if (!video || !video.duration || Number.isNaN(video.duration)) return;
      api
        .sendWatchProgress({
          movie_id: movieId,
          episode_id: episodeId ?? null,
          position_sec: video.currentTime,
          duration_sec: video.duration,
        })
        .catch(() => {});
    };

    const interval = window.setInterval(sendHeartbeat, 15_000);
    return () => {
      sendHeartbeat();
      window.clearInterval(interval);
    };
  }, [user, movieId, episodeId, playback?.hls_url]);

  if (playback?.hls_url) {
    return (
      <div className="ratio ratio-16x9 screen">
        <video
          ref={videoRef}
          controls
          playsInline
          poster={posterUrl ?? undefined}
          onPlay={() => {
            if (!suppressSyncRef.current && videoRef.current) {
              onLocalAction?.({ action: 'play', position: videoRef.current.currentTime });
            }
          }}
          onPause={() => {
            if (!suppressSyncRef.current && videoRef.current) {
              onLocalAction?.({ action: 'pause', position: videoRef.current.currentTime });
            }
          }}
          onSeeked={() => {
            if (!suppressSyncRef.current && videoRef.current) {
              onLocalAction?.({ action: 'seek', position: videoRef.current.currentTime });
            }
          }}
        />
      </div>
    );
  }

  const ytEmbed = toYouTubeEmbedUrl(playback?.trailer_url, false);
  if (ytEmbed) {
    return (
      <div className="ratio ratio-16x9 screen">
        <iframe
          src={ytEmbed}
          title={title}
          allow="autoplay; encrypted-media; fullscreen"
          allowFullScreen
        />
      </div>
    );
  }

  return (
    <div className="ratio ratio-16x9 screen">
      <div className="d-flex flex-column align-items-center justify-content-center h-100 p-4 text-center">
        <p className="mb-1 fw-bold">
          {playback?.media_status === 'processing'
            ? 'FFmpeg is transcoding multi-bitrate HLS segments…'
            : 'No HLS stream uploaded for this title yet.'}
        </p>
        <small style={{ opacity: 0.72 }}>Upload a video below to run the MinIO + RabbitMQ + FFmpeg pipeline.</small>
      </div>
    </div>
  );
};
