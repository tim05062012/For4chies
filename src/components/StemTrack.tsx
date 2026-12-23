import type { ComponentType, CSSProperties, SVGProps } from 'react';
import { Drum, Guitar, Mic2, Volume2, Waves } from 'lucide-react';
import type { PlayerEngine } from '../player';
import type { StemId } from '../types';
import type { StemMeta } from '../utils';
import Waveform from './Waveform';

const ICONS: Record<StemId, ComponentType<SVGProps<SVGSVGElement> & { size?: number }>> = {
  vocals: Mic2,
  drums: Drum,
  bass: Waves,
  other: Guitar,
};

interface Props {
  meta: StemMeta;
  peaks: number[];
  duration: number;
  engine: PlayerEngine | null;
  volume: number;
  muted: boolean;
  solo: boolean;
  dimmed: boolean;
  downbeats: number[];
  loopA: number | null;
  loopB: number | null;
  loopEnabled: boolean;
  onSeek: (time: number) => void;
  onToggleMute: () => void;
  onToggleSolo: () => void;
  onVolume: (value: number) => void;
}

export default function StemTrack({
  meta,
  peaks,
  duration,
  engine,
  volume,
  muted,
  solo,
  dimmed,
  downbeats,
  loopA,
  loopB,
  loopEnabled,
  onSeek,
  onToggleMute,
  onToggleSolo,
  onVolume,
}: Props) {
  const Icon = ICONS[meta.id];
  const silent = muted || dimmed;
  return (
    <div
      className={`stem-row ${silent ? 'is-silent' : ''} ${solo ? 'is-solo' : ''}`}
      style={{ '--stem-color': meta.color } as CSSProperties}
    >
      <div className="stem-info">
        <div className="stem-title-row">
          <span className="stem-icon">
            <Icon size={17} />
          </span>
          <div className="stem-titles">
            <span className="stem-name">{meta.label}</span>
            <span className="stem-hint">{meta.hint}</span>
          </div>
        </div>
        <div className="stem-controls">
          <button
            className={`ms-btn ${muted ? 'is-muted' : ''}`}
            onClick={onToggleMute}
            aria-pressed={muted}
            title={muted ? 'Включить дорожку' : 'Заглушить дорожку'}
          >
            M
          </button>
          <button
            className={`ms-btn ms-btn--solo ${solo ? 'is-solo' : ''}`}
            onClick={onToggleSolo}
            aria-pressed={solo}
            title="Соло — оставить только эту дорожку"
          >
            S
          </button>
          <Volume2 size={13} className="stem-vol-icon" />
          <input
            type="range"
            className="mini-range stem-volume"
            min={0}
            max={1.25}
            step={0.01}
            value={volume}
            onChange={(e) => onVolume(Number(e.target.value))}
            aria-label={`Громкость: ${meta.label}`}
            style={{ '--fill': `${Math.min(100, (volume / 1.25) * 100)}%` } as CSSProperties}
          />
        </div>
      </div>
      <Waveform
        peaks={peaks}
        color={meta.color}
        duration={duration}
        engine={engine}
        dimmed={silent}
        downbeats={downbeats}
        loopA={loopA}
        loopB={loopB}
        loopEnabled={loopEnabled}
        onSeek={onSeek}
      />
    </div>
  );
}
