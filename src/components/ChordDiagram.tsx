const PC: Record<string, number> = {
  C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, F: 5, 'E#': 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11,
};

// frets from low E to high e; -1 = muted, 0 = open
const OPEN: Record<string, number[]> = {
  '0|': [-1, 3, 2, 0, 1, 0],
  '2|': [-1, -1, 0, 2, 3, 2],
  '4|': [0, 2, 2, 1, 0, 0],
  '5|': [1, 3, 3, 2, 1, 1],
  '7|': [3, 2, 0, 0, 0, 3],
  '9|': [-1, 0, 2, 2, 2, 0],
  '11|': [-1, 2, 4, 4, 4, 2],
  '0|m': [-1, 3, 5, 5, 4, 3],
  '2|m': [-1, -1, 0, 2, 3, 1],
  '4|m': [0, 2, 2, 0, 0, 0],
  '5|m': [1, 3, 3, 1, 1, 1],
  '7|m': [3, 5, 5, 3, 3, 3],
  '9|m': [-1, 0, 2, 2, 1, 0],
  '11|m': [-1, 2, 4, 4, 3, 2],
  '0|7': [-1, 3, 2, 3, 1, 0],
  '2|7': [-1, -1, 0, 2, 1, 2],
  '4|7': [0, 2, 0, 1, 0, 0],
  '5|7': [1, 3, 1, 2, 1, 1],
  '7|7': [3, 2, 0, 0, 0, 1],
  '9|7': [-1, 0, 2, 0, 2, 0],
  '11|7': [-1, 2, 1, 2, 0, 2],
  '0|m7': [-1, 3, 5, 3, 4, 3],
  '2|m7': [-1, -1, 0, 2, 1, 1],
  '4|m7': [0, 2, 0, 0, 0, 0],
  '5|m7': [1, 3, 1, 1, 1, 1],
  '7|m7': [3, 5, 3, 3, 3, 3],
  '9|m7': [-1, 0, 2, 0, 1, 0],
  '11|m7': [-1, 2, 4, 2, 3, 2],
  '0|maj7': [-1, 3, 2, 0, 0, 0],
  '2|maj7': [-1, -1, 0, 2, 2, 2],
  '4|maj7': [0, 2, 1, 1, 0, 0],
  '5|maj7': [-1, -1, 3, 2, 1, 0],
  '7|maj7': [3, 2, 0, 0, 0, 2],
  '9|maj7': [-1, 0, 2, 1, 2, 0],
  '11|maj7': [-1, 2, 4, 3, 4, 2],
  '2|sus2': [-1, -1, 0, 2, 3, 0],
  '7|sus2': [3, 0, 0, 2, 3, 3],
  '9|sus2': [-1, 0, 2, 2, 0, 0],
  '2|sus4': [-1, -1, 0, 2, 3, 3],
  '7|sus4': [3, 3, 0, 0, 1, 3],
  '9|sus4': [-1, 0, 2, 2, 3, 0],
  '4|sus4': [0, 2, 2, 2, 0, 0],
};

const E_SHAPES: Record<string, number[]> = {
  '': [0, 2, 2, 1, 0, 0],
  m: [0, 2, 2, 0, 0, 0],
  '7': [0, 2, 0, 1, 0, 0],
  m7: [0, 2, 0, 0, 0, 0],
  maj7: [0, 2, 1, 1, 0, 0],
  sus4: [0, 2, 2, 2, 0, 0],
  sus2: [0, 2, 4, 4, 0, 0],
  dim: [0, 1, 2, 0, 0, 0],
  aug: [0, 3, 2, 1, 0, 0],
  '6': [0, 2, 2, 1, 2, 0],
  m6: [0, 2, 2, 0, 2, 0],
};

const A_SHAPES: Record<string, number[]> = {
  '': [-1, 0, 2, 2, 2, 0],
  m: [-1, 0, 2, 2, 1, 0],
  '7': [-1, 0, 2, 0, 2, 0],
  m7: [-1, 0, 2, 0, 1, 0],
  maj7: [-1, 0, 2, 1, 2, 0],
  sus4: [-1, 0, 2, 2, 3, 0],
  sus2: [-1, 0, 2, 2, 0, 0],
  dim: [-1, 0, 1, 2, 1, 0],
  aug: [-1, 0, 3, 2, 2, 0],
  '6': [-1, 0, 2, 2, 2, 2],
  m6: [-1, 0, 2, 2, 1, 2],
};

type Quality = '' | 'm' | '7' | 'm7' | 'maj7' | 'sus4' | 'sus2' | 'dim' | 'aug' | '6' | 'm6';

function qualityOf(suffix: string): Quality {
  const s = suffix.replace(/\(.*?\)/g, '').replace(/^M7/, 'maj7');
  if (/^maj7|^M7|^Δ7?/.test(s)) return 'maj7';
  if (/^m7b5|^m7-5/.test(s)) return 'm7';
  if (/^m6/.test(s)) return 'm6';
  if (/^m7|^m9|^m11|^m13/.test(s)) return 'm7';
  if (/^m/.test(s) && !/^maj/.test(s)) return 'm';
  if (/^sus2/.test(s)) return 'sus2';
  if (/^sus4|^sus/.test(s)) return 'sus4';
  if (/^dim|^°/.test(s)) return 'dim';
  if (/^aug|^\+/.test(s)) return 'aug';
  if (/^6/.test(s)) return '6';
  if (/^7|^9|^11|^13/.test(s)) return '7';
  return '';
}

export function chordShape(label: string): { frets: number[]; base: number } | null {
  const clean = (label || '').split('/')[0].trim();
  const match = clean.match(/^([A-G][#b]?)(.*)$/);
  if (!match) return null;
  const root = match[1];
  const pc = PC[root];
  if (pc == null) return null;
  const quality = qualityOf(match[2] || '');
  const key = `${pc}|${quality}`;
  let frets = OPEN[key];
  if (!frets) {
    const fE = (pc - 4 + 12) % 12;
    const fA = (pc - 9 + 12) % 12;
    const useA = fA < fE && fA <= 5;
    const base = useA ? A_SHAPES[quality] || A_SHAPES[''] : E_SHAPES[quality] || E_SHAPES[''];
    const fret = useA ? fA : fE;
    frets = base.map((v) => (v < 0 ? -1 : v + fret));
  }
  const positive = frets.filter((v) => v > 0);
  const base = positive.length ? Math.min(...positive) : 1;
  return { frets, base: base > 4 ? base : 1 };
}

interface Props {
  chord: string;
  className?: string;
}

/** Compact guitar chord diagram (6 strings, low E on the left). */
export default function ChordDiagram({ chord, className = '' }: Props) {
  const shape = chordShape(chord);
  if (!shape) return null;
  const { frets, base } = shape;
  const left = 12;
  const top = 22;
  const gapX = 9.6;
  const gapY = 11;
  const rows = 4;
  const width = left * 2 + gapX * 5;
  const height = top + gapY * rows + 8;

  return (
    <svg
      className={`chord-diagram ${className}`}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Аппликатура ${chord}`}
    >
      {/* fret grid */}
      {Array.from({ length: 6 }, (_, i) => (
        <line
          key={`s${i}`}
          x1={left + i * gapX}
          y1={top}
          x2={left + i * gapX}
          y2={top + gapY * rows}
          stroke="currentColor"
          strokeWidth={i === 0 || i === 5 ? 1.5 : 1}
          opacity={0.75}
        />
      ))}
      {Array.from({ length: rows + 1 }, (_, r) => (
        <line
          key={`f${r}`}
          x1={left}
          y1={top + r * gapY}
          x2={left + gapX * 5}
          y2={top + r * gapY}
          stroke="currentColor"
          strokeWidth={r === 0 && base === 1 ? 3 : 1}
          opacity={r === 0 && base === 1 ? 0.95 : 0.55}
        />
      ))}
      {base > 1 && (
        <text x={2} y={top + 10} fontSize="9" fill="currentColor" opacity={0.7}>
          {base}
        </text>
      )}
      {frets.map((v, i) => {
        const x = left + i * gapX;
        if (v < 0) {
          return (
            <g key={`m${i}`} stroke="currentColor" strokeWidth={1.3} opacity={0.7}>
              <line x1={x - 3} y1={top - 12} x2={x + 3} y2={top - 6} />
              <line x1={x + 3} y1={top - 12} x2={x - 3} y2={top - 6} />
            </g>
          );
        }
        if (v === 0) {
          return (
            <circle key={`o${i}`} cx={x} cy={top - 9} r={2.8} fill="none" stroke="currentColor" strokeWidth={1.3} opacity={0.75} />
          );
        }
        const row = v - base;
        if (row < 0 || row >= rows) return null;
        return (
          <circle
            key={`d${i}`}
            cx={x}
            cy={top + row * gapY + gapY / 2}
            r={3.4}
            fill="currentColor"
          />
        );
      })}
    </svg>
  );
}
