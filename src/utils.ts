import type { StemId } from './types';

export interface StemMeta {
  id: StemId;
  label: string;
  color: string;
  hint: string;
}

export const STEM_META: StemMeta[] = [
  { id: 'vocals', label: 'Вокал', color: '#ff5f8f', hint: 'Голос и бэк-вокал' },
  { id: 'drums', label: 'Ударные', color: '#ffb648', hint: 'Барабаны и перкуссия' },
  { id: 'bass', label: 'Бас', color: '#2dd4bf', hint: 'Бас-гитара и саб' },
  { id: 'other', label: 'Другое', color: '#8b7cff', hint: 'Гитары, клавиши, синты' },
];

export const STEM_IDS: StemId[] = ['vocals', 'drums', 'bass', 'other'];

export function stemLabel(id: string): string {
  return STEM_META.find((s) => s.id === id)?.label || id;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function formatTime(seconds: number, tenths = false): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  const base = `${m}:${String(s).padStart(2, '0')}`;
  if (!tenths) return base;
  const t = Math.floor((seconds - total) * 10);
  return `${base}.${t}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatMetaDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m} мин ${s} сек`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${i === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = Math.abs(n) % 10;
  const mod100 = Math.abs(n) % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const PC_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const PC_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const ROOT_TO_PC: Record<string, number> = {
  C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, F: 5,
  'E#': 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10,
  B: 11, Cb: 11,
};
const ROOTS_BY_LEN = Object.keys(ROOT_TO_PC).sort((a, b) => b.length - a.length);

function transposePart(part: string, semitones: number): string {
  for (const root of ROOTS_BY_LEN) {
    if (part.startsWith(root)) {
      const pc = ROOT_TO_PC[root];
      const rest = part.slice(root.length);
      const names = root.includes('b') ? PC_FLAT : PC_SHARP;
      return names[(((pc + semitones) % 12) + 12) % 12] + rest;
    }
  }
  return part;
}

export function transposeChord(label: string, semitones: number): string {
  if (!label || label === 'N.C' || !semitones) return label;
  return label
    .split('/')
    .map((part) => transposePart(part, semitones))
    .join('/');
}

export function transposeKey(key: string, semitones: number): string {
  if (!key || !semitones) return key;
  const match = key.match(/^([A-G][#b]?)(m?)$/);
  if (!match) return key;
  const root = match[1];
  const suffix = match[2];
  const pc = ROOT_TO_PC[root];
  const names = root.includes('b') ? PC_FLAT : PC_SHARP;
  return names[(((pc + semitones) % 12) + 12) % 12] + suffix;
}

export const LANGUAGES: { code: string; label: string }[] = [
  { code: 'auto', label: 'Определять автоматически' },
  { code: 'ru', label: 'Русский' },
  { code: 'en', label: 'English' },
  { code: 'uk', label: 'Українська' },
  { code: 'kk', label: 'Қазақша' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'it', label: 'Italiano' },
  { code: 'pt', label: 'Português' },
  { code: 'tr', label: 'Türkçe' },
  { code: 'pl', label: 'Polski' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'zh', label: '中文' },
];

export function languageLabel(code: string | null | undefined): string {
  if (!code) return 'язык не определён';
  const found = LANGUAGES.find((l) => l.code === code);
  return found ? found.label : code.toUpperCase();
}

export const WHISPER_MODEL_LABELS: Record<string, { name: string; hint: string }> = {
  base: { name: 'Base', hint: 'Быстрый · ~145 МБ · для простых песен' },
  small: { name: 'Small', hint: 'Оптимальный · ~484 МБ · хорош для русского и английского' },
  medium: { name: 'Medium', hint: 'Максимальное качество · ~1.5 ГБ · требует больше времени' },
};

export function gradientFor(color: string[]): string {
  const c = color && color.length >= 2 ? color : ['#7c5cff', '#22d3ee'];
  return `linear-gradient(135deg, ${c[0]} 0%, ${c[1]} 100%)`;
}

export function pickTextColor(color: string[]): string {
  const c = color && color.length >= 2 ? color : ['#7c5cff', '#22d3ee'];
  return `linear-gradient(135deg, ${c[0]}22 0%, ${c[1]}22 100%)`;
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}
