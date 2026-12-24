import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Loader2, RefreshCw, UploadCloud, X } from 'lucide-react';
import { api, IS_MOBILE, pickAudioMobile, subscribeUpdater, uploadSong } from './api';
import LibraryView from './components/LibraryView';
import { useToast } from './components/Overlay';
import SettingsModal from './components/SettingsModal';
import StudioView from './components/StudioView';
import { BrandMark } from './components/Visuals';
import type {
  Health,
  Settings,
  SongDetail,
  SongSummary,
  UpdaterStatus,
} from './types';

const DEFAULT_SETTINGS: Settings = {
  whisper_model: 'small',
  lyrics_language: 'auto',
  auto_lyrics: true,
  export_format: 'wav',
  separation_quality: 'standard',
  chord_source: 'mix',
};

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Неизвестная ошибка';
}

function TitleStrip() {
  return (
    <div className="title-strip">
      <BrandMark size={18} />
      <span className="title-strip-name">For4chies</span>
      <span className="title-strip-sep">·</span>
      <span className="title-strip-tag">бесплатная студия разбора песен</span>
    </div>
  );
}

function BootScreen({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  return (
    <div className="boot-screen">
      <TitleStrip />
      <div className="boot-card">
        <div className="boot-mark">
          <BrandMark size={62} />
        </div>
        {error ? (
          <>
            <h1>Не удалось запустить движок</h1>
            <p className="boot-error">{error}</p>
            <button className="btn btn--primary" onClick={onRetry}>
              <RefreshCw size={16} /> Попробовать снова
            </button>
          </>
        ) : (
          <>
            <h1>For4chies</h1>
            <p>Запускаем локальный аудиодвижок…</p>
            <div className="boot-bar">
              <span />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function StudioLoading({ onBack }: { onBack: () => void }) {
  return (
    <div className="studio-loading">
      <div className="studio-loading-head">
        <button className="back-btn" onClick={onBack} aria-label="Назад">
          ←
        </button>
        <div className="skeleton-line skeleton-line--title" />
      </div>
      <div className="studio-loading-body">
        <div className="studio-loading-panel">
          <Loader2 className="spin" size={26} />
          <span>Открываем трек…</span>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const { notify } = useToast();
  const [health, setHealth] = useState<Health | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [songs, setSongs] = useState<SongSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SongDetail | null>(null);
  const [detailTick, setDetailTick] = useState(0);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ name: string; percent: number } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updater, setUpdater] = useState<UpdaterStatus>(() => ({
    state: window.for4chies?.isPackaged ? 'idle' : 'development',
    version: window.for4chies?.version,
  }));
  const [dragActive, setDragActive] = useState(false);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const prevStatusRef = useRef<Map<string, string>>(new Map());
  const songsSigRef = useRef('');
  const prevUpdaterRef = useRef(updater.state);
  const dragDepthRef = useRef(0);

  // ------------------------------------------------------------ boot
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [h, s, list] = await Promise.all([api.health(), api.getSettings(), api.listSongs()]);
        if (cancelled) return;
        setHealth(h);
        setSettings(s);
        setSongs(list);
        prevStatusRef.current = new Map(list.map((x) => [x.id, x.status]));
        songsSigRef.current = JSON.stringify(
          list.map((x) => [x.id, x.updated_at, x.status, x.job?.progress, x.job?.stage_label]),
        );
        setUpdater((prev) => ({ ...prev, version: prev.version || h.version }));
      } catch (err) {
        if (!cancelled) setBootError(errorText(err));
      } finally {
        if (!cancelled) setBootLoading(false);
      }
    })();
    const unsub = subscribeUpdater((status) => {
      setUpdater(status);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  // ------------------------------------------------------------ updater toasts
  useEffect(() => {
    const prev = prevUpdaterRef.current;
    prevUpdaterRef.current = updater.state;
    if (updater.state !== 'downloaded') setUpdateBannerDismissed(false);
    if (updater.state === 'downloaded' && prev !== 'downloaded') {
      notify('success', 'Обновление готово', 'Перезапустите For4chies, чтобы установить новую версию.');
    }
    if (updater.state === 'error' && updater.manual) {
      notify('error', 'Не удалось проверить обновления', updater.message || 'Проверьте подключение к интернету.');
    }
    if (updater.state === 'not-available' && updater.manual) {
      notify('success', 'У вас последняя версия', `For4chies ${updater.version || ''} обновлён.`);
    }
  }, [updater, notify]);

  // ------------------------------------------------------------ library helpers
  const applySongs = useCallback(
    (list: SongSummary[], withTransitions: boolean) => {
      if (withTransitions) {
        const prev = prevStatusRef.current;
        for (const s of list) {
          const old = prev.get(s.id);
          if (old === 'processing' && s.status === 'ready') {
            notify('success', 'Трек готов', `«${s.title}» — можно слушать, разбирать и экспортировать`);
          } else if (old === 'processing' && s.status === 'error') {
            notify('error', 'Ошибка обработки трека', `«${s.title}»: ${s.error || 'не удалось завершить разбор'}`);
          }
        }
      }
      prevStatusRef.current = new Map(list.map((s) => [s.id, s.status]));
      songsSigRef.current = JSON.stringify(
        list.map((x) => [x.id, x.updated_at, x.status, x.job?.progress, x.job?.stage_label]),
      );
      setSongs(list);
    },
    [notify],
  );

  const reloadSongs = useCallback(
    async (force = false) => {
      try {
        const list = await api.listSongs();
        const sig = JSON.stringify(
          list.map((x) => [x.id, x.updated_at, x.status, x.job?.progress, x.job?.stage_label]),
        );
        if (force || sig !== songsSigRef.current) {
          applySongs(list, true);
        }
      } catch {
        /* engine temporarily unavailable: polling will retry */
      }
    },
    [applySongs],
  );

  // Poll library summaries (cheap) while the app is open.
  useEffect(() => {
    const id = window.setInterval(() => {
      void reloadSongs(false);
    }, 1400);
    return () => window.clearInterval(id);
  }, [reloadSongs]);

  // ------------------------------------------------------------ selected song detail polling
  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let alive = true;
    let timer = 0;
    const load = async (first: boolean) => {
      try {
        const d = await api.getSong(selectedId);
        if (!alive) return;
        setDetail(d);
        const busy =
          d.status === 'processing' ||
          d.status === 'pending' ||
          (d.job != null && ['queued', 'running'].includes(d.job.status));
        if (busy) {
          timer = window.setTimeout(() => void load(false), 800);
        }
      } catch (err) {
        if (!alive) return;
        if (first) {
          notify('error', 'Не удалось открыть трек', errorText(err));
          setSelectedId(null);
          setDetail(null);
        }
      }
    };
    void load(true);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [selectedId, detailTick, notify]);

  // ------------------------------------------------------------ navigation
  const openSong = useCallback((id: string) => {
    setDetail(null);
    setSelectedId(id);
  }, []);

  const backToLibrary = useCallback(() => {
    setSelectedId(null);
    setDetail(null);
    void reloadSongs(true);
  }, [reloadSongs]);

  const restartDetailPolling = useCallback(() => {
    setDetailTick((n) => n + 1);
  }, []);

  const onDetailPatched = useCallback((d: SongDetail) => {
    setDetail(d);
  }, []);

  // ------------------------------------------------------------ import
  const importFiles = useCallback(
    async (files: File[]) => {
      if (IS_MOBILE) {
        if (importing) return;
        setImporting({ name: 'Выбор аудиофайла…', percent: 0 });
        try {
          const picked = await pickAudioMobile();
          setImporting(null);
          if (!picked.length) return;
          let lastId: string | null = null;
          let uploaded = 0;
          for (const res of picked) {
            lastId = res.song.id;
            uploaded += 1;
            prevStatusRef.current.set(res.song.id, 'processing');
            notify('success', 'Трек добавлен', `«${res.song.title}» — начинаем разбор`);
          }
          await reloadSongs(true);
          if (uploaded === 1 && lastId) openSong(lastId);
        } catch (err) {
          setImporting(null);
          const msg = errorText(err);
          if (!/cancel/i.test(msg)) notify('error', 'Не удалось добавить трек', msg);
        }
        return;
      }
      const list = files.filter((f) => f.size > 0);
      if (!list.length) {
        notify('error', 'Пустой файл', 'Выберите аудиофайл с музыкой.');
        return;
      }
      let lastId: string | null = null;
      let uploaded = 0;
      for (const file of list) {
        if (file.size > 1024 * 1024 * 1024) {
          notify('error', 'Файл слишком большой', `«${file.name}» больше 1 ГБ.`);
          continue;
        }
        setImporting({ name: file.name, percent: 0 });
        try {
          const res = await uploadSong(file, (p) => {
            setImporting({ name: file.name, percent: p });
          });
          lastId = res.song.id;
          uploaded += 1;
          prevStatusRef.current.set(res.song.id, 'processing');
          await reloadSongs(true);
          notify('success', 'Трек добавлен', `«${res.song.title}» — начинаем разбор`);
        } catch (err) {
          notify('error', 'Не удалось добавить трек', `«${file.name}»: ${errorText(err)}`);
        }
      }
      setImporting(null);
      if (uploaded === 1 && lastId) {
        openSong(lastId);
      } else if (uploaded > 0) {
        await reloadSongs(true);
      }
    },
    [importing, notify, openSong, reloadSongs],
  );

  // ------------------------------------------------------------ drag & drop
  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setDragActive(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragActive(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setDragActive(false);
      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length) void importFiles(files);
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [importFiles]);

  // ------------------------------------------------------------ other actions
  const deleteSong = useCallback(
    async (song: SongSummary) => {
      try {
        await api.deleteSong(song.id);
        notify('success', 'Трек удалён', `«${song.title}» и его дорожки удалены с компьютера`);
        await reloadSongs(true);
      } catch (err) {
        notify('error', 'Не удалось удалить трек', errorText(err));
        throw err;
      }
    },
    [notify, reloadSongs],
  );

  const refreshHealth = useCallback(async () => {
    try {
      const h = await api.health();
      setHealth(h);
    } catch {
      /* keep the previous health snapshot */
    }
  }, []);

  const saveSettings = useCallback(
    async (patch: Partial<Settings>) => {
      const updated = await api.updateSettings(patch);
      setSettings(updated);
      setHealth((h) =>
        h
          ? {
              ...h,
              settings: updated,
              models: {
                ...h.models,
                whisper: { ...h.models.whisper, selected: updated.whisper_model },
              },
            }
          : h,
      );
      notify('success', 'Настройки сохранены');
      void refreshHealth();
    },
    [notify, refreshHealth],
  );

  const checkUpdates = useCallback(() => {
    const bridge = window.for4chies;
    if (!bridge) {
      setUpdater({ state: 'development', version: health?.version || '1.0.0', manual: true });
      notify('info', 'Проверка обновлений доступна в установленной версии приложения');
      return;
    }
    setUpdater((prev) => ({ ...prev, state: 'checking', manual: true }));
    void bridge.checkForUpdates();
  }, [health?.version, notify]);

  const installUpdate = useCallback(() => {
    window.for4chies?.installUpdate();
  }, []);

  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  // ------------------------------------------------------------ render
  if (bootLoading) return <BootScreen />;
  if (bootError) {
    return <BootScreen error={bootError} onRetry={() => window.location.reload()} />;
  }

  return (
    <div className="app">
      <TitleStrip />

      {updater.state === 'downloading' && (
        <div className="update-progress-top" title={`Загрузка обновления · ${Math.round(updater.percent || 0)}%`}>
          <span style={{ width: `${Math.max(2, updater.percent || 0)}%` }} />
        </div>
      )}

      {updater.state === 'downloaded' && !updateBannerDismissed && (
        <div className="update-banner">
          <div className="update-banner-text">
            <Download size={15} />
            <span>
              Обновление{updater.version ? ` v${updater.version}` : ''} готово к установке
            </span>
          </div>
          <button className="btn btn--primary btn--sm" onClick={installUpdate}>
            Перезапустить и обновить
          </button>
          <button
            className="icon-btn icon-btn--sm"
            onClick={() => setUpdateBannerDismissed(true)}
            aria-label="Скрыть уведомление об обновлении"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {selectedId && detail ? (
        <StudioView
          key={detail.id}
          song={detail}
          settings={settings}
          health={health}
          onBack={backToLibrary}
          onDetailPatched={onDetailPatched}
          restartDetailPolling={restartDetailPolling}
          onSongChanged={() => void reloadSongs(true)}
          onRefreshHealth={() => void refreshHealth()}
          onOpenSettings={openSettings}
        />
      ) : selectedId ? (
        <StudioLoading onBack={backToLibrary} />
      ) : (
        <LibraryView
          songs={songs}
          loading={bootLoading}
          health={health}
          updater={{ ...updater, version: updater.version || health?.version }}
          importing={importing}
          onOpenSong={openSong}
          onDeleteSong={deleteSong}
          onImportFiles={(files) => void importFiles(files)}
          onOpenSettings={openSettings}
          onCheckUpdates={checkUpdates}
          onInstallUpdate={installUpdate}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          health={health}
          settings={settings}
          updater={{ ...updater, version: updater.version || health?.version }}
          onClose={closeSettings}
          onSave={saveSettings}
          onCheckUpdates={checkUpdates}
          onInstallUpdate={installUpdate}
        />
      )}

      {dragActive && (
        <div className="drop-overlay">
          <div className="drop-overlay-card">
            <div className="drop-overlay-icon">
              <UploadCloud size={34} />
            </div>
            <h2>Отпустите файлы, чтобы добавить трек</h2>
            <p>For4chies сразу начнёт разбор: стемы, аккорды, темп и текст</p>
            <span>MP3 · WAV · FLAC · M4A · OGG · OPUS · AAC · WMA</span>
          </div>
        </div>
      )}
    </div>
  );
}
