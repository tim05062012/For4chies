import { useEffect, useMemo, useRef } from 'react';
import type { Analysis, ChordSegment } from '../types';
import { formatTime, transposeChord } from '../utils';
import ChordDiagram from './ChordDiagram';

interface Props {
  analysis: Analysis;
  chords: ChordSegment[];
  duration: number;
  currentTime: number;
  semitones: number;
  onSeek: (time: number) => void;
}

interface SheetBeat {
  time: number;
  end: number;
  chord: string;
  showLabel: boolean;
}

interface SheetBar {
  start: number;
  end: number;
  beats: SheetBeat[];
}

function chordInRange(chords: ChordSegment[], start: number, end: number): string {
  let best = '';
  let bestOverlap = 0;
  for (const c of chords) {
    const overlap = Math.min(end, c.end) - Math.max(start, c.start);
    if (overlap > bestOverlap + 1e-4) {
      bestOverlap = overlap;
      best = c.chord;
    }
  }
  return best;
}

export default function SongsterrSheet({ analysis, chords, duration, currentTime, semitones, onSeek }: Props) {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  // Static layout: only recomputed when the song/chords/transposition change,
  // not on every playback tick.
  const { bars, beatsPerBar, uniqueChords } = useMemo(() => {
    const bpb = Math.min(6, Math.max(2, Math.round(analysis.time_signature || 4)));
    const bpm = analysis.bpm_exact || analysis.bpm || 120;
    const beatDur = 60 / Math.max(30, bpm);
    const barDur = beatDur * bpb;
    const total = Math.max(duration, 0.1);

    const downs = (analysis.downbeats || [])
      .filter((t) => Number.isFinite(t) && t >= 0 && t < total - 0.05)
      .sort((a, b) => a - b);
    const starts: number[] = [];
    if (downs.length >= 2) {
      if (downs[0] > 0.25) starts.push(0);
      for (const t of downs) {
        if (!starts.length || t - starts[starts.length - 1] > 0.35) starts.push(t);
      }
      if (!starts.length || starts[0] > 0.2) starts.unshift(0);
      // Continue the bar grid if downbeats stop before the end of the track.
      let last = starts[starts.length - 1];
      while (last + barDur < total - 0.15 && starts.length < 600) {
        last += barDur;
        starts.push(last);
      }
    } else {
      for (let t = 0; t < total - 0.05 && starts.length < 600; t += barDur) starts.push(t);
    }
    if (!starts.length) starts.push(0);

    const out: SheetBar[] = [];
    let prevChord = '';
    for (let i = 0; i < starts.length; i++) {
      const start = starts[i];
      const naturalEnd = i + 1 < starts.length ? starts[i + 1] : Math.min(total, start + barDur);
      const end = Math.min(total, Math.max(start + 0.05, Math.min(naturalEnd, start + barDur * 1.5)));
      const span = end - start;
      const beats: SheetBeat[] = [];
      for (let k = 0; k < bpb; k++) {
        const t = start + (span * k) / bpb;
        const tEnd = start + (span * (k + 1)) / bpb;
        if (t >= total - 0.02) break;
        const raw = chordInRange(chords, t, Math.min(total, tEnd));
        const label = raw ? transposeChord(raw, semitones) : '';
        const showLabel = !!label && label !== prevChord;
        if (label) prevChord = label;
        beats.push({ time: t, end: tEnd, chord: label, showLabel });
      }
      out.push({ start, end, beats });
    }

    const seen = new Set<string>();
    const uniq: { chord: string; first: number }[] = [];
    for (const c of chords) {
      const label = transposeChord(c.chord, semitones);
      if (!label || seen.has(label)) continue;
      seen.add(label);
      uniq.push({ chord: label, first: c.start });
    }
    return { bars: out, beatsPerBar: bpb, uniqueChords: uniq };
  }, [analysis, chords, duration, semitones]);

  const activeBarIdx = useMemo(
    () => bars.findIndex((b) => currentTime >= b.start && currentTime < b.end),
    [bars, currentTime],
  );

  useEffect(() => {
    const el = activeRef.current;
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeBarIdx]);

  return (
    <div className="songsterr">
      {uniqueChords.length > 0 && (
        <div className="songsterr-shapes" aria-label="Аппликатуры аккордов">
          {uniqueChords.slice(0, 12).map((u) => {
            const isNow = bars[activeBarIdx]?.beats.some(
              (b) => b.chord === u.chord && currentTime >= b.time && currentTime < b.end,
            );
            return (
              <button
                key={u.chord}
                className={`songsterr-shape ${isNow ? 'is-active' : ''}`}
                onClick={() => onSeek(u.first + 0.01)}
                title={`${u.chord} · впервые на ${formatTime(u.first)} · перейти`}
              >
                <ChordDiagram chord={u.chord} />
                <span>{u.chord}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="songsterr-sheet" role="list" aria-label="Сетка аккордов по тактам">
        {bars.map((bar, bi) => {
          const barActive = bi === activeBarIdx;
          return (
            <div
              key={`${bar.start}-${bi}`}
              className={`sheet-bar ${barActive ? 'is-active' : ''}`}
              role="listitem"
              ref={barActive ? (el) => { if (el) activeRef.current = el.querySelector('button'); } : undefined}
            >
              <span className="sheet-bar-num">{bi + 1}</span>
              <div
                className="sheet-beats"
                style={{ gridTemplateColumns: `repeat(${beatsPerBar}, minmax(0, 1fr))` }}
              >
                {bar.beats.map((beat, k) => {
                  const active = currentTime >= beat.time && currentTime < beat.end;
                  const past = beat.end <= currentTime;
                  return (
                    <button
                      key={`${beat.time}-${k}`}
                      className={`sheet-beat ${active ? 'is-active' : ''} ${past ? 'is-past' : ''} ${
                        beat.showLabel ? 'has-chord' : ''
                      }`}
                      onClick={() => onSeek(beat.time + 0.01)}
                      title={`${formatTime(beat.time)}${beat.chord ? ` · ${beat.chord}` : ''}`}
                    >
                      <span className="sheet-chord">{beat.showLabel ? beat.chord : '\u00a0'}</span>
                      <span className="sheet-slash">/</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
