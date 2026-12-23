import type {
  ExportResult,
  Health,
  Job,
  Settings,
  SongDetail,
  SongSummary,
  UpdaterStatus,
} from './types';

function queryParam(name: string): string {
  try {
    return new URLSearchParams(window.location.search).get(name) || '';
  } catch {
    return '';
  }
}

export const API_BASE: string = (
  window.for4chies?.apiBase ||
  queryParam('api') ||
  'http://127.0.0.1:8756'
).replace(/\/$/, '');

export const API_TOKEN: string = window.for4chies?.token || queryParam('token') || '';

export function apiUrl(path: string): string {
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}

export function mediaUrl(songId: string, stem: string): string {
  const q = API_TOKEN ? `?token=${encodeURIComponent(API_TOKEN)}` : '';
  return apiUrl(`/api/songs/${encodeURIComponent(songId)}/audio/${encodeURIComponent(stem)}${q}`);
}

export function workletUrl(): string {
  return apiUrl('/static/soundtouch-processor.js');
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function extractDetail(data: unknown, fallback: string): string {
  if (data && typeof data === 'object') {
    const detail = (data as { detail?: unknown }).detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail) && detail.length) {
      const first = detail[0] as { msg?: string };
      if (first?.msg) return first.msg;
    }
  }
  return fallback;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: HeadersInit;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (API_TOKEN) headers.set('X-F4C-Token', API_TOKEN);
  let body: BodyInit | undefined;
  if (options.body !== undefined && options.body !== null) {
    if (options.body instanceof FormData || typeof options.body === 'string') {
      body = options.body;
    } else {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(options.body);
    }
  }
  let response: Response;
  try {
    response = await fetch(apiUrl(path), { method: options.method || 'GET', headers, body });
  } catch {
    throw new ApiError('Не удалось связаться с движком приложения. Попробуйте перезапустить For4chies.', 0);
  }
  if (!response.ok) {
    let data: unknown = null;
    try {
      data = await response.json();
    } catch {
      /* ignore */
    }
    throw new ApiError(extractDetail(data, `Ошибка ${response.status}`), response.status);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const api = {
  health: () => request<Health>('/api/health'),
  getSettings: () => request<Settings>('/api/settings'),
  updateSettings: (patch: Partial<Settings>) =>
    request<Settings>('/api/settings', { method: 'PATCH', body: patch }),
  listSongs: () => request<{ songs: SongSummary[] }>('/api/songs').then((r) => r.songs),
  getSong: (id: string) => request<SongDetail>(`/api/songs/${encodeURIComponent(id)}`),
  patchSong: (id: string, patch: { title?: string; artist?: string }) =>
    request<SongDetail>(`/api/songs/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  deleteSong: (id: string) =>
    request<{ ok: boolean }>(`/api/songs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  reprocessSong: (id: string, options?: { lyrics?: boolean; whisper_model?: string; language?: string }) =>
    request<{ job: Job; song: SongDetail }>(`/api/songs/${encodeURIComponent(id)}/reprocess`, {
      method: 'POST',
      body: options || {},
    }),
  startLyrics: (id: string, options?: { model?: string; language?: string }) =>
    request<{ job: Job }>(`/api/songs/${encodeURIComponent(id)}/lyrics`, {
      method: 'POST',
      body: options || {},
    }),
  getJob: (jobId: string) => request<Job>(`/api/jobs/${encodeURIComponent(jobId)}`),
  cancelJob: (jobId: string) =>
    request<{ ok: boolean; job: Job }>(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }),
  exportSong: (
    id: string,
    payload: { format: string; mode: 'mix' | 'stems'; stems: { id: string; volume: number }[] },
  ) =>
    request<ExportResult>(`/api/songs/${encodeURIComponent(id)}/export`, {
      method: 'POST',
      body: payload,
    }),
};

export function uploadSong(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<{ song: SongDetail; job: Job }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', apiUrl('/api/songs'));
    if (API_TOKEN) xhr.setRequestHeader('X-F4C-Token', API_TOKEN);
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };
    xhr.onerror = () =>
      reject(new ApiError('Не удалось загрузить файл в движок приложения.', 0));
    xhr.onload = () => {
      let data: unknown = xhr.response;
      if (!data && xhr.responseText) {
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          data = null;
        }
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data as { song: SongDetail; job: Job });
      } else {
        reject(new ApiError(extractDetail(data, `Ошибка загрузки (${xhr.status})`), xhr.status));
      }
    };
    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

export function exportDownloadUrl(filename: string): string {
  const q = API_TOKEN ? `?token=${encodeURIComponent(API_TOKEN)}` : '';
  return apiUrl(`/api/exports/${encodeURIComponent(filename)}${q}`);
}

export function subscribeUpdater(callback: (status: UpdaterStatus) => void): () => void {
  return window.for4chies?.onUpdaterStatus(callback) || (() => undefined);
}

