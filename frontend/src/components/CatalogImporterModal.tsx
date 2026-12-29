import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { usePreferences } from '../context/PreferencesContext';
import { useToast } from '../context/ToastContext';
import type { EnrichTrailersResult, ImportSourceInfo, ImportSyncResult } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
}

type SourceOption = 'all' | 'tvmaze' | 'kinocheck' | 'archive' | 'tmdb';

export const CatalogImporterModal: React.FC<Props> = ({ open, onClose }) => {
  const { user } = useAuth();
  const { lang } = usePreferences();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [sources, setSources] = useState<ImportSourceInfo[]>([]);
  const [source, setSource] = useState<SourceOption>('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(4);
  const [ingestVideo, setIngestVideo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportSyncResult | null>(null);
  const [enrichResult, setEnrichResult] = useState<EnrichTrailersResult | null>(null);

  useEffect(() => {
    if (!open) return;
    api
      .getImportSources()
      .then((res) => setSources(res.sources))
      .catch(() => {
        setSources([
          { id: 'tvmaze', name: 'TVmaze', kind: 'TV Series, Seasons, Episodes & Posters', requires_key: false, configured: true },
          { id: 'kinocheck', name: 'KinoCheck', kind: 'Official HD Movie & Series Trailers', requires_key: false, configured: true },
          { id: 'archive', name: 'Internet Archive', kind: 'Public-Domain Full Movies (+ Auto FFmpeg HLS)', requires_key: false, configured: true },
          { id: 'tmdb', name: 'TMDB', kind: 'Global Movies, Series & HD Posters', requires_key: true, configured: false },
        ]);
      });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const isFa = lang === 'fa';

  const handleSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      showToast(isFa ? 'برای همگام‌سازی ابتدا وارد حساب شوید.' : 'Log in to sync external catalogs.');
      return;
    }
    setBusy(true);
    setResult(null);
    setEnrichResult(null);
    try {
      const res = await api.syncCatalog({
        source,
        query: query.trim() || undefined,
        limit,
        ingest_video: ingestVideo,
        lang: isFa ? 'fa-IR' : 'en-US',
      });
      setResult(res);
      await queryClient.invalidateQueries({ queryKey: ['movies'] });
      showToast(
        isFa
          ? `${res.imported_count} عنوان جدید و ${res.episodes_added} قسمت اضافه شد.`
          : `Synced ${res.imported_count} new titles (+${res.episodes_added} episodes) into MinIO & MongoDB.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Catalog sync failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleEnrich = async () => {
    if (!user) {
      showToast(isFa ? 'برای تکمیل تریلرها ابتدا وارد شوید.' : 'Log in to enrich catalog trailers.');
      return;
    }
    setBusy(true);
    setResult(null);
    setEnrichResult(null);
    try {
      const res = await api.enrichTrailers(15);
      setEnrichResult(res);
      await queryClient.invalidateQueries({ queryKey: ['movies'] });
      showToast(
        isFa
          ? `تریلر/پوستر ${res.enriched_count} عنوان تکمیل شد.`
          : `Enriched ${res.enriched_count} existing titles with posters/trailers.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Trailer enrichment failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="trailer-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Free Catalog Importer"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="glass importer-box p-4">
        <div className="d-flex justify-content-between align-items-start gap-3 mb-3">
          <div>
            <span className="pill sun mb-2">
              {isFa ? 'منابع رایگان و خودکار' : 'Free Auto-Importer'}
            </span>
            <h2 className="h5 m-0">
              {isFa ? 'دریافت خودکار پوستر، تریلر و فیلم' : 'Sync Posters, Trailers & Open Cinema'}
            </h2>
            <p className="small m-0 mt-1" style={{ opacity: 0.78 }}>
              {isFa
                ? 'پوسترها بهینه شده و در MinIO ذخیره می‌شوند و متادیتا در MongoDB ثبت می‌شود.'
                : 'Posters are optimized into MinIO, metadata & episodes saved to MongoDB, and public-domain MP4s can auto-transcode via FFmpeg HLS.'}
            </p>
          </div>
          <button type="button" className="btn-x btn-sm-x" disabled={busy} onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="importer-sources mb-3">
          {sources.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={busy || (s.requires_key && !s.configured)}
              onClick={() => setSource(s.id)}
              className={`importer-source-card${source === s.id ? ' active' : ''}`}
            >
              <div className="d-flex justify-content-between align-items-center gap-2">
                <strong>{s.name}</strong>
                <span className={`pill ${s.configured ? 'sun' : ''}`} style={{ fontSize: '0.68rem' }}>
                  {!s.requires_key ? (isFa ? 'رایگان · بدون کلید' : 'Free · Keyless') : s.configured ? 'Active' : 'Set Key'}
                </span>
              </div>
              <small style={{ opacity: 0.78 }}>{s.kind}</small>
            </button>
          ))}
        </div>

        <form onSubmit={handleSync} className="d-flex flex-column gap-3">
          <div className="row g-2">
            <div className="col-md-5">
              <label className="form-label small mb-1">{isFa ? 'منبع' : 'Source'}</label>
              <select
                className="form-select"
                value={source}
                disabled={busy}
                onChange={(e) => setSource(e.target.value as SourceOption)}
              >
                <option value="all">{isFa ? 'همه منابع رایگان (TVmaze + KinoCheck + Archive)' : 'All Free Sources (Keyless)'}</option>
                <option value="tvmaze">TVmaze (Series + Episodes + Posters)</option>
                <option value="kinocheck">KinoCheck (Official HD Trailers)</option>
                <option value="archive">Internet Archive (Public-Domain Full Movies)</option>
                <option value="tmdb" disabled={!sources.find((s) => s.id === 'tmdb')?.configured}>
                  TMDB (Optional Key)
                </option>
              </select>
            </div>
            <div className="col-md-5">
              <label className="form-label small mb-1">
                {isFa ? 'جستجو (اختیاری — خالی = ترندها)' : 'Search Title (optional — blank = trending)'}
              </label>
              <input
                type="text"
                className="form-control"
                value={query}
                disabled={busy}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isFa ? 'مثلاً Stranger Things یا Sherlock' : 'e.g. Stranger Things, Dune, Noir'}
              />
            </div>
            <div className="col-md-2">
              <label className="form-label small mb-1">{isFa ? 'تعداد' : 'Count'}</label>
              <select
                className="form-select"
                value={limit}
                disabled={busy}
                onChange={(e) => setLimit(Number(e.target.value))}
              >
                <option value={2}>2</option>
                <option value={4}>4</option>
                <option value={6}>6</option>
                <option value={10}>10</option>
              </select>
            </div>
          </div>

          {(source === 'archive' || source === 'all') && (
            <label className="d-flex align-items-center gap-2 small" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={ingestVideo}
                disabled={busy}
                onChange={(e) => setIngestVideo(e.target.checked)}
              />
              <span>
                {isFa
                  ? 'دانلود خودکار فایل MP4 فیلم‌های آزاد Archive.org به MinIO و تبدیل به HLS با FFmpeg'
                  : 'Auto-ingest Archive.org public-domain MP4 into MinIO & queue FFmpeg HLS transcoding (slower)'}
              </span>
            </label>
          )}

          {!user ? (
            <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 p-3 rounded-4" style={{ background: '#140f2299' }}>
              <span className="small">
                {isFa ? 'برای شروع همگام‌سازی ابتدا وارد حساب کاربری شوید.' : 'Sign in to import titles into your Vesper library.'}
              </span>
              <Link className="btn-x sun btn-sm-x" to="/login" onClick={onClose}>
                {isFa ? 'ورود / ثبت‌نام' : 'Sign in'}
              </Link>
            </div>
          ) : (
            <div className="d-flex flex-wrap gap-2">
              <button type="submit" className="btn-x sun" disabled={busy}>
                {busy
                  ? isFa
                    ? 'در حال دریافت و ذخیره در MinIO...'
                    : 'Syncing to MinIO & MongoDB…'
                  : isFa
                    ? '⬇ همگام‌سازی اکنون'
                    : '⬇ Sync Now'}
              </button>
              <button
                type="button"
                className="btn-x sea"
                disabled={busy}
                onClick={handleEnrich}
              >
                {isFa ? '✨ تکمیل تریلر فیلم‌های فعلی' : '✨ Fill Missing Trailers'}
              </button>
            </div>
          )}
        </form>

        {result && (
          <div className="mt-3 p-3 rounded-4" style={{ background: '#140f22b8', border: '1px solid #ffffff22' }}>
            <div className="small mb-2" style={{ color: 'var(--sun)', fontWeight: 700 }}>
              {isFa
                ? `انجام شد: ${result.imported_count} جدید · ${result.updated_count} به‌روزرسانی · ${result.episodes_added} قسمت · ${result.transcode_queued} صف تبدیل HLS`
                : `Done: ${result.imported_count} new · ${result.updated_count} updated · ${result.episodes_added} episodes · ${result.transcode_queued} HLS jobs queued`}
            </div>
            {result.imported.length > 0 && (
              <div className="d-flex flex-wrap gap-2">
                {result.imported.map((item) => (
                  <Link
                    key={item.slug}
                    to={`/movie/${item.slug}`}
                    className="pill chip-btn"
                    onClick={onClose}
                  >
                    {item.title} · {item.source}
                  </Link>
                ))}
              </div>
            )}
            {result.errors.length > 0 && (
              <div className="small mt-2" style={{ color: '#ffb4a9', opacity: 0.9 }}>
                {result.errors.slice(0, 3).join(' | ')}
              </div>
            )}
          </div>
        )}

        {enrichResult && (
          <div className="mt-3 p-3 rounded-4" style={{ background: '#140f22b8', border: '1px solid #ffffff22' }}>
            <div className="small" style={{ color: 'var(--sun)', fontWeight: 700 }}>
              {isFa
                ? `${enrichResult.checked} عنوان بررسی شد و ${enrichResult.enriched_count} عنوان با تریلر/پوستر تکمیل شد.`
                : `Checked ${enrichResult.checked} titles and enriched ${enrichResult.enriched_count} with trailers/posters.`}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
