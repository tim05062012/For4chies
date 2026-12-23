import { Capacitor, registerPlugin } from '@capacitor/core';
import type {
  ExportResult,
  Health,
  Job,
  Settings,
  SongDetail,
  SongSummary,
  UpdaterStatus,
} from './types';

// The native Android plugin is registered in MainActivity (For4chiesPlugin.java).
const Native: any = registerPlugin('For4chiesNative');

interface RuntimeInfo {
  filesDir: string;
  version: string;
  versionCode: number;
  platform: string;
}

let runtime: RuntimeInfo = { filesDir: '', version: '1.0.1', versionCode: 10001, platform: 'android' };
const updaterListeners = new Set<(status: UpdaterStatus) => void>();
let bridgeReady = false;
let nativeUpdaterHandle: { remove?: () => Promise<void> } | null = null;
let updaterPollTimer: number | null = null;

function asStatus(data: any): UpdaterStatus {
  return {
    state: data?.state || 'idle',
    version: data?.version,
    percent: typeof data?.percent === 'number' ? data.percent : undefined,
    transferred: data?.transferred,
    total: data?.total,
    message: data?.message,
    manual: !!data?.manual,
  };
}

function emitUpdaterStatus(status: UpdaterStatus): void {
  updaterListeners.forEach((cb) => {
    try {
      cb(status);
    } catch {
      /* ignore */
    }
  });
}

/**
 * Capacitor's BridgeWebViewClient calls bridge.reset() on every main-frame page start, which
 * clears native plugin event listeners. On a fast local page that reset can land right after
 * our first addListener, so the listener is re-registered shortly after boot (flushing any
 * events the native side retained) and again whenever the app returns to the foreground.
 */
async function registerUpdaterListener(): Promise<void> {
  const prev = nativeUpdaterHandle;
  nativeUpdaterHandle = null;
  if (prev?.remove) {
    try {
      await prev.remove();
    } catch {
      /* ignore */
    }
  }
  try {
    const handle = await Native.addListener('updaterStatus', (data: any) => {
      emitUpdaterStatus(asStatus(data));
    });
    nativeUpdaterHandle = (handle as { remove?: () => Promise<void> }) || null;
  } catch {
    nativeUpdaterHandle = null;
  }
}

/**
 * Fallback status delivery: polls the native updater while a check/download is in flight so
 * the UI still progresses even if a WebView reset removed the event listener.
 */
function startUpdaterPolling(delayMs = 150): void {
  if (updaterPollTimer != null) return;
  const started = Date.now();
  let lastKey = '';
  let sawActive = false;
  let idleTicks = 0;
  const tick = async () => {
    updaterPollTimer = null;
    let raw: any = null;
    try {
      raw = await Native.getUpdaterStatus();
    } catch {
      raw = null;
    }
    if (raw) {
      const status = asStatus(raw);
      const key = `${status.state}|${status.version || ''}|${status.percent ?? ''}|${status.message || ''}`;
      if (key !== lastKey) {
        lastKey = key;
        emitUpdaterStatus(status);
      }
      if (status.state === 'checking' || status.state === 'available' || status.state === 'downloading') {
        sawActive = true;
        idleTicks = 0;
      } else {
        idleTicks += 1;
      }
    }
    const elapsed = Date.now() - started;
    const finished =
      (sawActive && idleTicks >= 2) || (!sawActive && idleTicks >= 5) || elapsed > 15 * 60 * 1000;
    if (finished) return;
    updaterPollTimer = window.setTimeout(tick, 400);
  };
  updaterPollTimer = window.setTimeout(tick, delayMs);
}

export async function setupMobileBridge(): Promise<void> {
  if (bridgeReady) return;
  runtime = (await Native.getRuntimeInfo()) as RuntimeInfo;
  await registerUpdaterListener();
  const bridge = {
    apiBase: '',
    token: '',
    version: runtime.version,
    platform: 'android',
    isPackaged: true,
    saveExport: async (options: { sourcePath: string; defaultName: string }) => {
      try {
        const res = await Native.saveExport({ sourcePath: options.sourcePath, defaultName: options.defaultName });
        return { saved: !!res?.saved, path: res?.path };
      } catch (err) {
        return { saved: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    revealPath: async (_target: string) => false,
    checkForUpdates: async () => {
      try {
        await Native.checkForUpdates();
      } catch {
        /* status events are sent via updaterStatus listener */
      }
      startUpdaterPolling(150);
    },
    installUpdate: () => {
      void Native.installUpdate().catch(() => undefined);
    },
    onUpdaterStatus: (callback: (status: UpdaterStatus) => void) => {
      updaterListeners.add(callback);
      return () => updaterListeners.delete(callback);
    },
    openExternal: async (url: string) => {
      try {
        await Native.openExternal({ url });
        return true;
      } catch {
        return false;
      }
    },
  };
  (window as unknown as { for4chies?: typeof bridge }).for4chies = bridge;
  bridgeReady = true;
  // Re-register after the initial page start in case onPageStarted -> bridge.reset() raced with us.
  window.setTimeout(() => {
    void registerUpdaterListener();
  }, 2500);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void registerUpdaterListener();
  });
  // Auto-check for a newer APK on startup (silent on network errors).
  window.setTimeout(() => {
    void Native.checkForUpdates()
      .then(() => startUpdaterPolling(200))
      .catch(() => undefined);
  }, 6500);
}

export function mobileMediaUrl(songId: string, stem: string): string {
  const rel = stem === 'original' ? 'original.wav' : `stems/${stem}.wav`;
  const path = `${runtime.filesDir}/songs/${songId}/${rel}`;
  try {
    return Capacitor.convertFileSrc(path);
  } catch {
    return `file://${path}`;
  }
}

export function mobileWorkletUrl(): string {
  try {
    return new URL('soundtouch-processor.js', window.location.href).href;
  } catch {
    return 'soundtouch-processor.js';
  }
}

export const mobileApi = {
  health: (): Promise<Health> => Native.health(),
  getSettings: (): Promise<Settings> => Native.getSettings(),
  updateSettings: (patch: Partial<Settings>): Promise<Settings> => Native.updateSettings(patch),
  listSongs: async (): Promise<SongSummary[]> => {
    const res = await Native.listSongs();
    return (res?.songs || []) as SongSummary[];
  },
  getSong: (id: string): Promise<SongDetail> => Native.getSong({ id }),
  patchSong: (id: string, patch: { title?: string; artist?: string }): Promise<SongDetail> =>
    Native.patchSong({ id, ...patch }),
  deleteSong: async (id: string): Promise<{ ok: boolean }> => {
    await Native.deleteSong({ id });
    return { ok: true };
  },
  reprocessSong: (
    id: string,
    options?: { lyrics?: boolean; whisper_model?: string; language?: string },
  ): Promise<{ job: Job; song: SongDetail }> => Native.reprocessSong({ id, ...(options || {}) }),
  startLyrics: (id: string, options?: { model?: string; language?: string }): Promise<{ job: Job }> =>
    Native.startLyrics({ id, model: options?.model, language: options?.language }),
  getJob: (jobId: string): Promise<Job> => Native.getJob({ jobId }),
  cancelJob: async (jobId: string): Promise<{ ok: boolean; job: Job }> => {
    const ok = await Native.cancelJob({ jobId });
    return { ok: !!ok?.ok, job: ok?.job };
  },
  exportSong: (
    id: string,
    payload: { format: string; mode: 'mix' | 'stems'; stems: { id: string; volume: number }[] },
  ): Promise<ExportResult> => Native.exportSong({ id, ...payload }),
};

/** Opens the Android document picker, copies/decodes selected audio and queues processing. */
export async function pickAudioMobile(): Promise<{ song: SongDetail; job: Job }[]> {
  let res: any;
  try {
    res = await Native.pickAudio();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/cancel/i.test(msg)) return [];
    throw err;
  }
  const items: any[] = res?.songs || [];
  const out: { song: SongDetail; job: Job }[] = [];
  let firstError = '';
  for (const item of items) {
    if (item?.error) {
      if (!firstError) firstError = String(item.error);
    } else if (item?.song) {
      out.push(item as { song: SongDetail; job: Job });
    }
  }
  if (!out.length && firstError) throw new Error(firstError);
  return out;
}

export function subscribeUpdaterMobile(callback: (status: UpdaterStatus) => void): () => void {
  updaterListeners.add(callback);
  return () => updaterListeners.delete(callback);
}

export function uploadSongMobile(): Promise<{ song: SongDetail; job: Job }> {
  return Promise.reject(new Error('Используйте выбор файла на Android'));
}

export function exportDownloadUrlMobile(_filename: string): string {
  return '';
}
