import * as http from './api.http';
import * as mobile from './api.mobile';
import type { ExportResult, Job, Settings, SongDetail, UpdaterStatus } from './types';

declare const __F4C_MOBILE__: boolean;

/** True in the Capacitor Android build (Vite define __F4C_MOBILE__). */
export const IS_MOBILE: boolean = typeof __F4C_MOBILE__ !== 'undefined' && __F4C_MOBILE__;

export const API_BASE: string = IS_MOBILE ? '' : http.API_BASE;
export const API_TOKEN: string = IS_MOBILE ? '' : http.API_TOKEN;

export function apiUrl(path: string): string {
  return http.apiUrl(path);
}

export function mediaUrl(songId: string, stem: string): string {
  return IS_MOBILE ? mobile.mobileMediaUrl(songId, stem) : http.mediaUrl(songId, stem);
}

export function workletUrl(): string {
  return IS_MOBILE ? mobile.mobileWorkletUrl() : http.workletUrl();
}

interface MobileCapableApi {
  health: () => Promise<any>;
  getSettings: () => Promise<Settings>;
  updateSettings: (patch: Partial<Settings>) => Promise<Settings>;
  listSongs: () => Promise<any[]>;
  getSong: (id: string) => Promise<SongDetail>;
  patchSong: (id: string, patch: { title?: string; artist?: string }) => Promise<SongDetail>;
  deleteSong: (id: string) => Promise<{ ok: boolean }>;
  reprocessSong: (
    id: string,
    options?: { lyrics?: boolean; whisper_model?: string; language?: string },
  ) => Promise<{ job: Job; song: SongDetail }>;
  startLyrics: (id: string, options?: { model?: string; language?: string }) => Promise<{ job: Job }>;
  getJob: (jobId: string) => Promise<Job>;
  cancelJob: (jobId: string) => Promise<{ ok: boolean; job: Job }>;
  exportSong: (
    id: string,
    payload: { format: string; mode: 'mix' | 'stems'; stems: { id: string; volume: number }[] },
  ) => Promise<ExportResult>;
}

export const api: MobileCapableApi = IS_MOBILE ? (mobile.mobileApi as unknown as MobileCapableApi) : (http.api as unknown as MobileCapableApi);

export function uploadSong(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<{ song: SongDetail; job: Job }> {
  if (IS_MOBILE) return mobile.uploadSongMobile();
  return http.uploadSong(file, onProgress);
}

export function exportDownloadUrl(filename: string): string {
  return IS_MOBILE ? mobile.exportDownloadUrlMobile(filename) : http.exportDownloadUrl(filename);
}

export function subscribeUpdater(callback: (status: UpdaterStatus) => void): () => void {
  return IS_MOBILE ? mobile.subscribeUpdaterMobile(callback) : http.subscribeUpdater(callback);
}

/** Mobile only: opens the system file picker and returns imported songs. */
export function pickAudioMobile(): Promise<{ song: SongDetail; job: Job }[]> {
  return IS_MOBILE ? mobile.pickAudioMobile() : Promise.resolve([]);
}
