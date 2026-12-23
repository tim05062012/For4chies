import type { CSSProperties } from 'react';
import { gradientFor } from '../utils';

export function BrandMark({ size = 38 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true" className="brand-mark">
      <defs>
        <linearGradient id="f4c-logo-grad" x1="4" y1="4" x2="44" y2="44" gradientUnits="userSpaceOnUse">
          <stop stopColor="#8b6cff" />
          <stop offset="0.55" stopColor="#5b8cff" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
        <linearGradient id="f4c-logo-shine" x1="8" y1="6" x2="30" y2="40" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ffffff" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="13" fill="url(#f4c-logo-grad)" />
      <rect x="2" y="2" width="44" height="44" rx="13" fill="url(#f4c-logo-shine)" />
      <rect x="10.5" y="19" width="4.2" height="10" rx="2.1" fill="white" />
      <rect x="17" y="12.5" width="4.2" height="23" rx="2.1" fill="white" />
      <rect x="23.5" y="16.5" width="4.2" height="15" rx="2.1" fill="white" fillOpacity="0.95" />
      <rect x="30" y="10" width="4.2" height="28" rx="2.1" fill="white" fillOpacity="0.92" />
      <circle cx="38.2" cy="13.2" r="2.3" fill="#c9fff8" />
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`logo ${compact ? 'logo--compact' : ''}`}>
      <BrandMark size={compact ? 28 : 38} />
      {!compact && (
        <div className="logo-text">
          <span className="logo-name">For4chies</span>
          <span className="logo-sub">free stem studio</span>
        </div>
      )}
    </div>
  );
}

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function Cover({
  color,
  id,
  title,
  size = 'card',
  className = '',
}: {
  color: string[];
  id: string;
  title: string;
  size?: 'card' | 'mini' | 'hero';
  className?: string;
}) {
  const seed = hashString(id || title || 'for4chies');
  const bars = Array.from({ length: 25 }, (_, i) => {
    const n = (seed >> (i % 24)) ^ (i * 2654435761);
    const base = Math.abs(Math.sin((i + 1) * 1.7 + (seed % 97))) * 0.62 + 0.2;
    const jitter = ((n >>> (i % 8)) & 15) / 15;
    return Math.min(0.95, base + jitter * 0.25);
  });
  const style: CSSProperties = { background: gradientFor(color) };
  const initial = (title || '?').trim().charAt(0).toUpperCase() || '♪';
  return (
    <div className={`cover cover--${size} ${className}`} style={style}>
      <div className="cover-grid" />
      <div className="cover-glow" />
      <div className="cover-bars" aria-hidden="true">
        {bars.map((h, i) => (
          <span key={i} style={{ height: `${Math.round(h * 100)}%` }} />
        ))}
      </div>
      {size !== 'mini' && <span className="cover-initial">{initial}</span>}
    </div>
  );
}
