import { useEffect, useRef } from 'react';

const MATRIX_GLYPHS =
  '01アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン0123456789ABCDEF#$%*+-<>';

interface MatrixRainCanvasProps {
  /** Tailwind opacity utility class controlling rain intensity. */
  opacityClass?: string;
  /** Column glyph size in CSS pixels. */
  fontSize?: number;
  /** Optional additional class names. */
  className?: string;
}

/**
 * Lightweight animated Matrix code rain canvas rendered in #00ffcc neon cyan-green.
 * Respects `prefers-reduced-motion` by drawing a single crisp static frame.
 */
export function MatrixRainCanvas({
  opacityClass = 'opacity-55',
  fontSize = 14,
  className = '',
}: MatrixRainCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const context = el.getContext('2d');
    if (!context) return;

    const canvas: HTMLCanvasElement = el;
    const ctx: CanvasRenderingContext2D = context;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let drops: number[] = [];
    let speeds: number[] = [];
    let rafId: number | null = null;
    let lastFrameTime = 0;
    const frameIntervalMs = 52; // ~19 fps for authentic crisp Matrix cadence & low CPU usage

    function pickGlyph(): string {
      return MATRIX_GLYPHS[Math.floor(Math.random() * MATRIX_GLYPHS.length)];
    }

    function initColumns(w: number, h: number) {
      width = Math.max(1, Math.floor(w));
      height = Math.max(1, Math.floor(h));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const cols = Math.max(1, Math.ceil(width / fontSize));
      const maxRows = Math.max(1, Math.ceil(height / fontSize));
      drops = Array.from({ length: cols }, () => Math.random() * maxRows);
      speeds = Array.from({ length: cols }, () => 0.45 + Math.random() * 0.85);

      ctx.clearRect(0, 0, width, height);
      ctx.font = `600 ${fontSize}px "IBM Plex Mono", "Courier New", monospace`;
      ctx.textBaseline = 'top';

      // Pre-seed short vertical trails so rain looks alive on frame 1 (and under reduced motion)
      for (let i = 0; i < cols; i++) {
        const headRow = Math.floor(drops[i]);
        const trailLen = 4 + Math.floor(Math.random() * 7);
        for (let t = trailLen; t >= 0; t--) {
          const y = (headRow - t) * fontSize;
          if (y < -fontSize || y > height) continue;
          const alpha = t === 0 ? 0.92 : Math.max(0.06, (1 - t / (trailLen + 1)) * 0.48);
          ctx.fillStyle =
            t === 0 ? `rgba(186, 255, 243, ${alpha})` : `rgba(0, 255, 204, ${alpha})`;
          ctx.fillText(pickGlyph(), i * fontSize, y);
        }
      }
    }

    const parent = canvas.parentElement;
    const initialRect = (parent ?? canvas).getBoundingClientRect();
    initColumns(initialRect.width || 360, initialRect.height || 480);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && parent) {
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const nextW = Math.floor(entry.contentRect.width);
        const nextH = Math.floor(entry.contentRect.height);
        if (nextW > 0 && nextH > 0 && (Math.abs(nextW - width) > 2 || Math.abs(nextH - height) > 2)) {
          initColumns(nextW, nextH);
        }
      });
      resizeObserver.observe(parent);
    }

    if (reducedMotion) {
      return () => {
        resizeObserver?.disconnect();
      };
    }

    const render = (now: number) => {
      rafId = window.requestAnimationFrame(render);
      if (document.hidden) return;
      if (now - lastFrameTime < frameIntervalMs) return;
      lastFrameTime = now;

      // Gently fade previous glyphs so trailing glow dissolves without hiding underlying photo
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'source-over';

      ctx.font = `600 ${fontSize}px "IBM Plex Mono", "Courier New", monospace`;
      ctx.textBaseline = 'top';

      for (let i = 0; i < drops.length; i++) {
        const y = Math.floor(drops[i]) * fontSize;
        const x = i * fontSize;

        // Paint luminous trailing character right behind the head
        const prevY = y - fontSize;
        if (prevY >= 0 && prevY <= height) {
          ctx.fillStyle = 'rgba(0, 255, 204, 0.62)';
          ctx.fillText(pickGlyph(), x, prevY);
        }

        // Paint bright leading glyph
        if (y >= -fontSize && y <= height) {
          ctx.fillStyle = Math.random() > 0.72 ? '#d8fff8' : '#00ffcc';
          ctx.fillText(pickGlyph(), x, y);
        }

        drops[i] += speeds[i];
        if (y > height + fontSize * 2 && Math.random() > 0.965) {
          drops[i] = -Math.random() * 6;
          speeds[i] = 0.45 + Math.random() * 0.85;
        }
      }
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
    };
  }, [fontSize]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`absolute inset-0 w-full h-full pointer-events-none select-none ${opacityClass} ${className}`}
    />
  );
}
