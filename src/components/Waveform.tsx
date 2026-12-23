import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { PlayerEngine } from '../player';
import { clamp, formatTime } from '../utils';

interface Props {
  peaks: number[];
  color: string;
  duration: number;
  engine: PlayerEngine | null;
  dimmed?: boolean;
  downbeats?: number[];
  loopA: number | null;
  loopB: number | null;
  loopEnabled: boolean;
  onSeek: (time: number) => void;
}

export default function Waveform({
  peaks,
  color,
  duration,
  engine,
  dimmed = false,
  downbeats = [],
  loopA,
  loopB,
  loopEnabled,
  onSeek,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const staticRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const peaksRef = useRef(peaks);
  const colorRef = useRef(color);
  const dimRef = useRef(dimmed);
  const loopRef = useRef({ a: loopA, b: loopB, enabled: loopEnabled, downbeats, duration });
  const draggingRef = useRef(false);
  const dragTimeRef = useRef<number | null>(null);
  const engineRef = useRef(engine);
  const [dragTime, setDragTime] = useState<number | null>(null);

  peaksRef.current = peaks;
  colorRef.current = color;
  dimRef.current = dimmed;
  loopRef.current = { a: loopA, b: loopB, enabled: loopEnabled, downbeats, duration };
  engineRef.current = engine;

  const rebuildStatic = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (w <= 0 || h <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    sizeRef.current = { w, h, dpr };

    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const off = document.createElement('canvas');
    off.width = Math.round(w * dpr);
    off.height = Math.round(h * dpr);
    const ctx = off.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const { a, b, enabled, downbeats: db, duration: dur } = loopRef.current;
    const peaksArr = peaksRef.current || [];
    const halfH = h / 2 - 3;
    const centerY = h / 2;
    const colW = 3;
    const columns = Math.max(1, Math.floor(w / colW));
    const n = peaksArr.length;

    // Downbeat grid (subtle).
    if (db && db.length > 1 && dur > 0 && w / db.length > 10) {
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      for (const t of db) {
        const x = (t / dur) * w;
        if (x < 1 || x > w - 1) continue;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, 6);
        ctx.lineTo(Math.round(x) + 0.5, h - 6);
        ctx.stroke();
      }
    }

    // Loop range shading.
    if (a != null && b != null && dur > 0 && b > a) {
      const xa = clamp(a / dur, 0, 1) * w;
      const xb = clamp(b / dur, 0, 1) * w;
      ctx.fillStyle = enabled ? 'rgba(250, 204, 21, 0.10)' : 'rgba(255,255,255,0.035)';
      ctx.fillRect(xa, 0, xb - xa, h);
      ctx.strokeStyle = enabled ? 'rgba(250, 204, 21, 0.65)' : 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      for (const x of [xa, xb]) {
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, 0);
        ctx.lineTo(Math.round(x) + 0.5, h);
        ctx.stroke();
      }
    }

    if (!n) return;
    const dim = dimRef.current;
    const col = colorRef.current;

    // Filled waveform silhouette + individual mirrored bars.
    for (let c = 0; c < columns; c++) {
      const start = Math.floor((c / columns) * n);
      const end = Math.max(start + 1, Math.floor(((c + 1) / columns) * n));
      let peak = 0;
      for (let i = start; i < end && i < n; i++) {
        if (peaksArr[i] > peak) peak = peaksArr[i];
      }
      const barH = Math.max(1.5, Math.pow(peak, 0.95) * halfH * 0.96);
      const x = c * colW + 0.5;
      const barW = colW - 1.1;

      ctx.globalAlpha = dim ? 0.25 : 0.92;
      ctx.fillStyle = col;
      if (typeof ctx.roundRect === 'function') {
        ctx.beginPath();
        ctx.roundRect(x, centerY - barH, barW, barH, 1);
        ctx.fill();
      } else {
        // Older Android WebView builds predate CanvasPath.roundRect.
        ctx.fillRect(x, centerY - barH, barW, barH);
      }

      ctx.globalAlpha = dim ? 0.16 : 0.48;
      if (typeof ctx.roundRect === 'function') {
        ctx.beginPath();
        ctx.roundRect(x, centerY + 1, barW, barH, 1);
        ctx.fill();
      } else {
        ctx.fillRect(x, centerY + 1, barW, barH);
      }
    }
    ctx.globalAlpha = 1;

    // Soft center line.
    ctx.fillStyle = dim ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.14)';
    ctx.fillRect(0, centerY, w, 1);

    staticRef.current = off;
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const off = staticRef.current;
    if (!canvas || !off) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { w, h, dpr } = sizeRef.current;
    if (w <= 0) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(off, 0, 0);

    const eng = engineRef.current;
    const dur = loopRef.current.duration || eng?.getDuration() || 0;
    const time = dragTimeRef.current ?? (eng ? eng.getTime() : 0);
    if (dur > 0) {
      const x = clamp(time / dur, 0, 1) * w;
      const px = Math.round(x * dpr) / dpr;
      // Playhead line with a subtle glow.
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.shadowColor = 'rgba(255,255,255,0.55)';
      ctx.shadowBlur = 7;
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 1);
      ctx.lineTo(px, h - 1);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(px, h / 2, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }, []);

  // Rebuild static layer when visual inputs change or container resizes.
  useEffect(() => {
    rebuildStatic();
    draw();
  }, [peaks, color, dimmed, loopA, loopB, loopEnabled, downbeats, duration, rebuildStatic, draw]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => {
      rebuildStatic();
      draw();
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [rebuildStatic, draw]);

  // Subscribe to engine frames for the playhead.
  useEffect(() => {
    const eng = engine;
    if (!eng) return;
    const offFrame = eng.subscribeFrame(() => draw());
    const offState = eng.subscribe(() => {
      rebuildStatic();
      draw();
    });
    draw();
    return () => {
      offFrame();
      offState();
    };
  }, [engine, draw, rebuildStatic]);

  const timeFromEvent = (clientX: number): number => {
    const wrap = wrapRef.current;
    if (!wrap) return 0;
    const rect = wrap.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    const dur = loopRef.current.duration || engineRef.current?.getDuration() || 0;
    return ratio * dur;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const t = timeFromEvent(e.clientX);
    draggingRef.current = true;
    dragTimeRef.current = t;
    setDragTime(t);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    draw();
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const t = timeFromEvent(e.clientX);
    dragTimeRef.current = t;
    setDragTime(t);
    draw();
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>, cancel = false) => {
    if (!draggingRef.current) return;
    const t = timeFromEvent(e.clientX);
    draggingRef.current = false;
    dragTimeRef.current = null;
    setDragTime(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!cancel) onSeek(t);
    draw();
  };

  const dur = duration || engine?.getDuration() || 0;
  const bubbleLeft = dragTime != null && dur > 0 ? `${clamp((dragTime / dur) * 100, 2, 98)}%` : '0%';

  return (
    <div
      ref={wrapRef}
      className="waveform"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finishDrag(e)}
      onPointerCancel={(e) => finishDrag(e, true)}
      role="slider"
      aria-label="Позиция воспроизведения"
      aria-valuemin={0}
      aria-valuemax={Math.round(dur)}
      aria-valuenow={Math.round(engine?.getTime() || 0)}
      tabIndex={-1}
    >
      <canvas ref={canvasRef} className="waveform-canvas" />
      {dragTime != null && (
        <div className="waveform-bubble" style={{ left: bubbleLeft }}>
          {formatTime(dragTime, true)}
        </div>
      )}
    </div>
  );
}
