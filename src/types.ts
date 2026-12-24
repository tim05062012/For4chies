export type StemId = 'vocals' | 'drums' | 'bass' | 'other';

export type SeparationQuality = 'standard' | 'pro';
export type ChordSource = 'mix' | 'other' | 'bass' | 'vocals';
export type ChordView = 'chords' | 'songsterr';

export interface ReprocessOptions {
  lyrics?: boolean;
  whisper_model?: string;
  language?: string;
  separation_quality?: SeparationQuality | string;
  chord_source?: ChordSource | string;
}

export interface Job {
  id: string;
  song_id: string;
  kind: 'process' | 'lyrics' | string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  stage_key: string;
  stage_label: string;
  progress: number;
  message: string | null;
  error: string | null;
  created_at: number;
  updated_at: number;
  started_at: number | null;
  finished_at: number | null;
  queue_position?: number;
}

export interface ChordSegment {
  start: number;
  end: number;
  chord: string;
}

export interface Analysis {
  bpm: number | null;
  bpm_exact: number | null;
  time_signature: number;
  key: string;
  key_root: string;
  key_mode: 'major' | 'minor' | string;
  key_name_ru: string;
  key_confidence: number;
  beats: number[];
  downbeats: number[];
  chords: ChordSegment[];
  chord_count: number;
  chord_model: string;
  chord_fallback: boolean;
  chord_source?: ChordSource | string;
  analyzed_at: number;
}

export interface LyricLine {
  start: number;
  end: number;
  text: string;
}

export interface Lyrics {
  lines: LyricLine[];
  text: string;
  language: string | null;
  language_probability: number;
  model: string;
  source: string;
  duration: number;
  generated_at: number;
  elapsed_sec?: number;
  message?: string | null;
  instrumental?: boolean;
}

export interface SongSummary {
  id: string;
  title: string;
  artist: string;
  album?: string;
  duration: number;
  status: 'processing' | 'ready' | 'error' | 'pending' | string;
  created_at: number;
  updated_at: number;
  color: string[];
  source_ext: string;
  source_size: number;
  error: string | null;
  warnings: string[];
  stems: StemId[];
  has_analysis: boolean;
  has_lyrics: boolean;
  bpm: number | null;
  key: string | null;
  job?: Job | null;
}

export interface StemStat {
  rms: number;
  peak: number;
  duration: number;
}

export interface SongDetail extends SongSummary {
  peaks: Partial<Record<StemId | 'original', number[]>>;
  stem_stats?: Partial<Record<StemId, StemStat>>;
  analysis: Analysis | null;
  lyrics: Lyrics | null;
  original_filename?: string;
  job?: Job | null;
}

export interface WhisperModelInfo {
  id: string;
  title: string;
  size_mb: number;
  installed: boolean;
}

export interface Health {
  status: string;
  app: string;
  version: string;
  device: string;
  ffmpeg_ok: boolean;
  data_dir: string;
  free: boolean;
  license: string;
  models: {
    demucs: { id: string; name: string; installed: boolean; bundled: boolean; will_download: boolean };
    beat_this: { id: string; name: string; installed: boolean };
    chords: { id: string; name: string; installed: boolean };
    whisper: { selected: string; installed: boolean; models: WhisperModelInfo[] };
  };
  settings: Settings;
}

export interface Settings {
  whisper_model: 'base' | 'small' | 'medium' | string;
  lyrics_language: string;
  auto_lyrics: boolean;
  export_format: 'wav' | 'mp3' | 'flac' | string;
  separation_quality?: SeparationQuality | string;
  chord_source?: ChordSource | string;
}

export interface ExportResult {
  path: string;
  filename: string;
  size: number;
  format: string;
  mode: string;
  stems?: string[];
}

export type UpdaterState =
  | 'idle'
  | 'development'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export interface UpdaterStatus {
  state: UpdaterState;
  version?: string;
  percent?: number;
  transferred?: number;
  total?: number;
  message?: string;
  manual?: boolean;
}

export interface Toast {
  id: number;
  type: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}
