import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { ChordSegment } from '../types';
import { transposeChord } from '../utils';

const ROOT_HUES: Record<string, number> = {
  C: 265, 'C#': 290, Db: 290, D: 220, 'D#': 200, Eb: 200, E: 170, F: 140,
  'F#': 110, Gb: 110, G: 80, 'G#': 45, Ab: 45, A: 25, 'A#': 5, Bb: 5, B: 330,
};

function hueForChord(label: string): number {
  const root = label
    .split('/')[0]
    .replace(/(maj7|maj9|maj13|maj|m7b5|m7|m9|m11|m13|m6|m\(maj7\)|m|dim7|dim|aug|sus2|sus4|7sus4|7|9|11|13|6)/g, '');
  return ROOT_HUES[root] ?? 250;
}

interface Props {
  chords: ChordSegment[];
  duration: number;
  currentTime: number;
  semitones: number;
  onSeek: (time: number) => void;
}

export default function ChordStrip({ chords, duration, currentTime, semitones, onSeek }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [stripWidth, setStripWidth] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setStripWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [chords.length]);

  if (!chords.length || duration <= 0) {
    return (
      <div className="chord-strip chord-strip--empty">
        <span>Аккорды не распознаны</span>
      </div>
    );
  }
  return (
    <div className="chord-strip" aria-label="Аккорды трека" ref={wrapRef}>
      {chords.map((seg, idx) => {
        const left = (seg.start / duration) * 100;
        const width = Math.max(0.15, ((seg.end - seg.start) / duration) * 100);
        const label = transposeChord(seg.chord, semitones);
        const active = currentTime >= seg.start && currentTime < seg.end;
        const hue = hueForChord(seg.chord);
        const widthPx = stripWidth > 0 ? (width / 100) * stripWidth : 0;
        const neededPx = label.length * 7.1 + 12;
        const showLabel = stripWidth > 0 ? widthPx >= neededPx : width > 2.2;
        return (
          <button
            key={`${seg.start}-${idx}`}
            className={`chord-block ${active ? 'is-active' : ''} ${currentTime >= seg.end ? 'is-past' : ''}`}
            style={
              {
                left: `${left}%`,
                width: `${width}%`,
                '--chord-hue': hue,
              } as CSSProperties
            }
            onClick={() => onSeek(seg.start + 0.01)}
            title={`${label} · ${seg.start.toFixed(1)} с`}
            aria-label={`${label}, ${seg.start.toFixed(1)} секунд`}
          >
            {showLabel && <span>{label}</span>}
            {active && !showLabel && <span className="chord-block-float">{label}</span>}
          </button>
        );
      })}
    </div>
  );
}
