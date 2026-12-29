import React, { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useMoviesQuery, useNewsQuery } from '../api/queries';
import { usePreferences } from '../context/PreferencesContext';

const FALLBACK_SKIES: [string, string][] = [
  ['#2b2463', '#ff8a6b'],
  ['#0f1b4d', '#6f7bf0'],
  ['#ff6b5e', '#ffd9a0'],
  ['#31507a', '#cfe3f2'],
  ['#7a2745', '#ffb066'],
  ['#0d3b4f', '#6fd0c5'],
];

function makeFallbackImg(idx: number): HTMLImageElement {
  const im = new Image();
  const [a, b] = FALLBACK_SKIES[idx % FALLBACK_SKIES.length];
  im.src =
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 200 300"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="200" height="300" fill="url(#g)"/><circle cx="100" cy="110" r="46" fill="#ffe7bd" opacity=".6"/><path fill="#140f22" d="M0 245q100-40 200 0v55H0z"/></svg>`
    );
  return im;
}

/**
 * GPU-optimized background Cinema Canvas:
 * - Automatically pauses RAF loop when document.hidden is true
 * - Automatically pauses on /watch/* routes so video decoding gets full GPU budget
 * - Respects user Low Motion / Performance Mode toggle
 * - Avoids expensive canvas shadowBlur calls (uses lightweight accent strokes instead)
 */
export const CinemaCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const location = useLocation();
  const { lowMotion } = usePreferences();
  const { data: movies = [] } = useMoviesQuery();
  const { data: news = [] } = useNewsQuery();

  const routeRef = useRef(location.pathname);
  routeRef.current = location.pathname;

  const moviesRef = useRef(movies);
  moviesRef.current = movies;

  const newsRef = useRef(news);
  newsRef.current = news;

  const isWatchRoute = location.pathname.startsWith('/watch/');

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const g = cv.getContext('2d');
    if (!g) return;

    if (isWatchRoute || lowMotion) {
      g.clearRect(0, 0, cv.width, cv.height);
      return;
    }

    let W = (cv.width = window.innerWidth);
    let H = (cv.height = window.innerHeight);
    let mx = W * 0.3;
    let my = H * 0.55;
    let tx = mx;
    let ty = my;
    let ang = 0;
    let spin = 0;
    let dirR = 1;
    let lastSY = window.scrollY;
    let rafId = 0;
    let paused = document.hidden;

    const dust = Array.from({ length: 56 }, () => [
      Math.random(),
      Math.random(),
      Math.random() * 1.8 + 0.5,
    ]);

    const imgs: HTMLImageElement[] = (moviesRef.current.length ? moviesRef.current : Array(6).fill(null)).map(
      (m, i) => {
        if (m?.poster_url) {
          const im = new Image();
          im.crossOrigin = 'anonymous';
          im.onerror = () => {
            im.src = makeFallbackImg(i).src;
          };
          im.src = m.poster_url;
          return im;
        }
        return makeFallbackImg(i);
      }
    );

    const crop = (im?: HTMLImageElement): [number, number, number, number] => {
      const iw = im && im.naturalWidth > 0 ? im.naturalWidth : 400;
      const ih = im && im.naturalHeight > 0 ? im.naturalHeight : 600;
      const w = iw * (0.45 + Math.random() * 0.45);
      const h = Math.min(ih * 0.9, w * 0.5625);
      return [Math.random() * Math.max(1, iw - w), Math.random() * Math.max(1, ih - h), w, h];
    };

    const pick = () => Math.floor(Math.random() * Math.max(1, imgs.length));

    const frs = Array.from({ length: 8 }, () => {
      const a = pick();
      return {
        fx: Math.random(),
        fy: Math.random(),
        z: 0.45 + 0.55 * Math.random(),
        v: 0.015 + Math.random() * 0.024,
        rot: (Math.random() - 0.5) * 0.32,
        a,
        ca: crop(imgs[a]),
        b: 0,
        cb: crop(imgs[0]),
        mix: 1,
        next: 1500 + Math.random() * 5000,
        ox: 0,
        oy: 0,
        k: 0,
      };
    }).sort((p, q) => p.z - q.z);

    function swap(f: (typeof frs)[number], t: number) {
      f.b = pick();
      f.cb = crop(imgs[f.b]);
      f.mix = 0;
      f.next = t + 4500 + Math.random() * 5000;
    }

    function drawFrames(t: number) {
      if (!g) return;
      const n = W < 700 ? 4 : frs.length;
      g.textAlign = 'center';
      for (let i = 0; i < n; i++) {
        const f = frs[i];
        const fw = (W < 700 ? 150 : 210) * (0.6 + f.z * 0.6);
        const m = fw * 0.05;
        const iw = fw - 2 * m;
        const ih = iw * 0.5625;
        const bh = fw * 0.09;
        const fh = ih + 2 * bh;
        const span = H + 2 * fh;
        const cx = f.fx * W - (mx - W / 2) * 0.04 * f.z;
        const cy =
          (((f.fy * span - t * f.v * span * 0.001 - window.scrollY * 0.25 * f.z) % span) + span) %
            span -
          fh;
        const dx = cx - mx;
        const dy = cy - my;
        const d = Math.hypot(dx, dy) || 1;
        const k = Math.max(0, 1 - d / 260);
        f.k += (k - f.k) * 0.12;
        f.ox += ((dx / d) * f.k * 32 - f.ox) * 0.1;
        f.oy += ((dy / d) * f.k * 32 - f.oy) * 0.1;

        if (t > f.next && f.mix >= 1) swap(f, t);
        if (f.mix < 1) {
          f.mix = Math.min(1, f.mix + 0.02);
          if (f.mix >= 1) {
            f.a = f.b;
            f.ca = f.cb;
          }
        }

        const al = Math.min(0.92, (0.12 + f.k * 0.78) * (0.55 + f.z * 0.58));
        const ix = -iw / 2;
        const iy = -ih / 2;

        g.save();
        g.translate(cx + f.ox, cy + f.oy);
        g.rotate(f.rot * (1 - f.k * 0.8));
        g.scale(1 + f.k * 0.12, 1 + f.k * 0.12);
        g.globalAlpha = al;

        // Lightweight border glow instead of GPU-heavy shadowBlur
        g.fillStyle = '#07040f';
        g.beginPath();
        if (g.roundRect) g.roundRect(-fw / 2, -fh / 2, fw, fh, 8);
        else g.rect(-fw / 2, -fh / 2, fw, fh);
        g.fill();

        if (f.k > 0.15) {
          g.strokeStyle = `rgba(255,217,160,${0.25 + f.k * 0.65})`;
          g.lineWidth = 2;
          g.stroke();
        }

        g.fillStyle = '#ffe7bd';
        for (let x = -fw / 2 + fw * 0.05; x < fw / 2 - fw * 0.08; x += fw * 0.1) {
          g.fillRect(x, -fh / 2 + bh * 0.3, fw * 0.05, bh * 0.4);
          g.fillRect(x, fh / 2 - bh * 0.7, fw * 0.05, bh * 0.4);
        }

        const put = (q: number, c: [number, number, number, number]) => {
          const im = imgs[q];
          if (im && im.complete && im.naturalWidth > 0) {
            const sx = Math.min(c[0], Math.max(0, im.naturalWidth - 10));
            const sy = Math.min(c[1], Math.max(0, im.naturalHeight - 10));
            const sw = Math.min(c[2], im.naturalWidth - sx);
            const sh = Math.min(c[3], im.naturalHeight - sy);
            if (sw > 4 && sh > 4) g.drawImage(im, sx, sy, sw, sh, ix, iy, iw, ih);
          }
        };

        put(f.a, f.ca);
        if (f.mix < 1) {
          g.globalAlpha = al * f.mix;
          put(f.b, f.cb);
        }

        const labelMovie = moviesRef.current[f.a];
        if (f.k > 0.35 && labelMovie) {
          g.globalAlpha = f.k;
          g.fillStyle = '#ffd9a0';
          g.font = '800 13px Manrope, sans-serif';
          g.fillText(labelMovie.title, 0, fh / 2 + 18);
        }
        g.restore();
      }
      g.textAlign = 'start';
      g.globalAlpha = 1;
    }

    function wheel(x: number, y: number, r: number, a: number) {
      if (!g) return;
      const k = Math.max(0, 1 - Math.hypot(x - mx, y - my) / (r * 1.6));
      g.save();
      g.translate(x, y);
      g.rotate(a);
      g.globalAlpha = 0.55 + k * 0.4;
      g.lineWidth = 3;
      g.strokeStyle = k > 0.05 ? '#ffd9a0' : '#ffe7bd55';
      g.fillStyle = '#ffffff0f';
      g.beginPath();
      g.arc(0, 0, r, 0, 7);
      g.fill();
      g.stroke();
      g.strokeStyle = '#ffd9a02a';
      g.lineWidth = r * 0.2;
      g.beginPath();
      g.arc(0, 0, r * 0.66, 0, 7);
      g.stroke();
      g.lineWidth = 2;
      g.strokeStyle = '#ffe7bd66';
      g.beginPath();
      g.arc(0, 0, r * 0.2, 0, 7);
      g.stroke();
      for (let i = 0; i < 6; i++) {
        g.rotate(Math.PI / 3);
        g.fillStyle = '#07040f';
        g.beginPath();
        g.arc(r * 0.5, 0, r * 0.14, 0, 7);
        g.fill();
        g.stroke();
        g.beginPath();
        g.moveTo(r * 0.2, 0);
        g.lineTo(r * 0.36, 0);
        g.stroke();
      }
      g.restore();
    }

    function drawReelBg() {
      if (!g) return;
      const R = Math.min(W, H) * 0.3;
      const y0 = -window.scrollY * 0.12;
      ang += (0.004 + spin) * dirR;
      spin *= 0.96;
      const x1 = W * 0.1;
      const y1 = H * 0.3 + y0;
      const x2 = W * 0.92;
      const y2 = H * 0.76 + y0;
      const r2 = R * 0.8;
      const p0: [number, number] = [x1 + R * 0.2, y1 + R * 0.66];
      const c1: [number, number] = [x1 + W * 0.22, y1 + H * 0.5];
      const c2: [number, number] = [x2 - W * 0.28, y2 - H * 0.55];
      const p3: [number, number] = [x2 - r2 * 0.1, y2 - r2 * 0.66];
      const pt = (u: number): [number, number] => {
        const v = 1 - u;
        return [
          v * v * v * p0[0] + 3 * v * v * u * c1[0] + 3 * v * u * u * c2[0] + u * u * u * p3[0],
          v * v * v * p0[1] + 3 * v * v * u * c1[1] + 3 * v * u * u * c2[1] + u * u * u * p3[1],
        ];
      };

      g.save();
      g.lineCap = 'round';
      g.strokeStyle = '#ffffff12';
      g.lineWidth = 56;
      g.beginPath();
      g.moveTo(p0[0], p0[1]);
      g.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p3[0], p3[1]);
      g.stroke();
      g.restore();

      const N = 34;
      const off = ((ang * 0.12) % 1 + 1) % 1;
      for (let k = 0; k < N; k++) {
        const u = (k / N + off) % 1;
        const [x, y] = pt(u);
        const [x3, y3] = pt(Math.min(1, u + 0.01));
        const th = Math.atan2(y3 - y, x3 - x);
        const near = Math.max(0, 1 - Math.hypot(x - mx, y - my) / 220);
        g.save();
        g.translate(x, y);
        g.rotate(th);
        g.globalAlpha = 0.35 + near * 0.58;
        g.fillStyle = '#a99dff22';
        g.fillRect(-14, -16, 28, 32);
        g.fillStyle = '#ffe7bd';
        g.fillRect(-4, -25, 8, 6);
        g.fillRect(-4, 19, 8, 6);
        g.restore();
      }
      wheel(x1, y1, R, ang);
      wheel(x2, y2, r2, -ang * 1.3);
      g.globalAlpha = 1;
    }

    function drawStrip(y: number, tilt: number, shift: number) {
      if (!g) return;
      g.save();
      g.translate(W / 2, y);
      g.rotate(tilt);
      g.fillStyle = '#ffffff0d';
      g.fillRect(-W, -45, W * 2, 90);
      for (let x = -W + (shift % 60); x < W; x += 60) {
        g.fillStyle = '#ffffff26';
        g.fillRect(x, -39, 16, 10);
        g.fillRect(x, 29, 16, 10);
        g.fillStyle = '#a99dff14';
        g.fillRect(x - 8, -22, 52, 44);
      }
      g.restore();
    }

    function drawNewsBg(t: number) {
      if (!g) return;
      g.clearRect(0, 0, W, H);
      mx += (tx - mx) * 0.05;
      my += (ty - my) * 0.05;
      const bg = g.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#2a4fc040');
      bg.addColorStop(1, '#ff6b5e22');
      g.fillStyle = bg;
      g.fillRect(0, 0, W, H);

      const heads = newsRef.current.length
        ? newsRef.current.map((n) => n.title)
        : ['Vesper Cinema', 'Films After Dusk', 'Screening Room'];
      const line = heads.join('    ✦    ') + '    ✦    ';

      g.font = '800 24px Manrope, sans-serif';
      g.textBaseline = 'middle';
      const w = Math.max(200, g.measureText(line).width);
      const rows = Math.ceil(H / 72) + 1;
      for (let r = 0; r < rows; r++) {
        const y = r * 72 + 36;
        const dir = r % 2 ? 1 : -1;
        const off = ((t * 0.035 * (1 + (r % 3) * 0.35) * dir) % w + w) % w;
        const d = Math.abs(y - my) / H;
        g.fillStyle = `rgba(255,231,189,${Math.max(0.05, 0.2 - d * 0.3)})`;
        for (let x = -off; x < W; x += w) g.fillText(line, x, y);
      }
      for (let k = 0; k < 4; k++) {
        const p = (t / 2600 + k / 4) % 1;
        g.strokeStyle = `rgba(255,217,160,${0.38 * (1 - p)})`;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(mx, my, p * 340, 0, 7);
        g.stroke();
      }
    }

    function draw(t: number) {
      if (!g) return;
      const path = routeRef.current;
      if (path === '/news') {
        drawNewsBg(t);
        return;
      }

      g.clearRect(0, 0, W, H);
      mx += (tx - mx) * 0.05;
      my += (ty - my) * 0.05;
      const move = t * 0.03 + window.scrollY * 0.6;

      if (path === '/') drawFrames(t);
      else if (path === '/screening-room') drawReelBg();
      else {
        drawStrip(H * 0.2, -0.12, move);
        drawStrip(H * 0.82, 0.1, -move);
      }

      const beam = g.createLinearGradient(W, 0, mx, my);
      beam.addColorStop(0, '#ffd9a055');
      beam.addColorStop(1, '#ffd9a005');
      const a = Math.atan2(my, mx - W);
      const len = Math.hypot(mx - W, my) * 1.35;
      g.fillStyle = beam;
      g.beginPath();
      g.moveTo(W, 0);
      g.lineTo(W + Math.cos(a - 0.17) * len, Math.sin(a - 0.17) * len);
      g.lineTo(W + Math.cos(a + 0.17) * len, Math.sin(a + 0.17) * len);
      g.fill();

      g.fillStyle = '#ffe7bd';
      dust.forEach(([x, y, r], i) => {
        const px = x * W + Math.sin(t / 1900 + i) * 30;
        const py = (y * H + t * 0.012 * r) % H;
        g.globalAlpha = Math.abs(Math.atan2(py, px - W) - a) < 0.17 ? 0.82 : 0.16;
        g.beginPath();
        g.arc(px, py, r, 0, 7);
        g.fill();
      });
      g.globalAlpha = 1;
    }

    const loop = (t: number) => {
      if (paused) return;
      draw(t);
      rafId = requestAnimationFrame(loop);
    };

    const onVisibilityChange = () => {
      paused = document.hidden;
      if (!paused) {
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(loop);
      } else {
        cancelAnimationFrame(rafId);
      }
    };

    const onResize = () => {
      W = cv.width = window.innerWidth;
      H = cv.height = window.innerHeight;
      mx = tx = W * 0.3;
      my = ty = H * 0.55;
    };

    const onPointerMove = (e: PointerEvent) => {
      tx = e.clientX;
      ty = e.clientY;
      spin = Math.min(0.12, spin + Math.hypot(e.movementX || 0, e.movementY || 0) * 0.0005);
    };

    const onPointerDown = (e: PointerEvent) => {
      tx = e.clientX;
      ty = e.clientY;
      const target = e.target as HTMLElement | null;
      if (target?.closest('a,button,input,select,textarea,dialog,.glass')) return;
      if (routeRef.current === '/screening-room') {
        dirR *= -1;
        spin = 0.1;
      } else if (routeRef.current === '/') {
        const hit = frs.filter((x) => x.k > 0.3).sort((p, q) => q.k - p.k)[0];
        if (hit) swap(hit, performance.now());
      }
    };

    const onScroll = () => {
      spin = Math.min(0.12, spin + Math.abs(window.scrollY - lastSY) * 0.003);
      lastSY = window.scrollY;
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('scroll', onScroll, { passive: true });

    if (!paused) {
      rafId = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', onScroll);
    };
  }, [isWatchRoute, lowMotion, movies.length]);

  return <canvas id="cinema" ref={canvasRef} aria-hidden="true" />;
};
