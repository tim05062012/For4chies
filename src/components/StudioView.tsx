import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Download,
  FileText,
  Guitar,
  Info,
  Loader2,
  Music2,
  Pencil,
  RefreshCw,
  Settings as SettingsIcon,
  Timer,
  X,
} from 'lucide-react';
import { api } from '../api';
import { PlayerEngine } from '../player';
import type { EngineState, MixerState } from '../player';
import type { Health, Job, Lyrics, ReprocessOptions, Settings, SongDetail, StemId } from '../types';
import {
  formatDuration,
  formatTime,
  STEM_META,
  transposeChord,
  transposeKey,
} from '../utils';
import ChordStrip from './ChordStrip';
import ChordsPanel from './ChordsPanel';
import ExportModal from './ExportModal';
import LyricsPanel from './LyricsPanel';
import { Modal, useToast } from './Overlay';
import ReprocessModal from './ReprocessModal';
import StemTrack from './StemTrack';
import { ErrorView, ProcessingView } from './StudioStates';
import Transport from './Transport';
import { Cover } from './Visuals';

interface Props {
  song: SongDetail;
  settings: Settings;
  health: Health | null;
  onBack: () => void;
  onDetailPatched: (song: SongDetail) => void;
  restartDetailPolling: () => void;
  onSongChanged: () => void;
  onRefreshHealth: () => void;
  onOpenSettings: () => void;
}

interface SavedPrefs {
  tempo?: number;
  pitch?: number;
  master?: number;
  volumes?: Partial<Record<StemId, number>>;
  muted?: Partial<Record<StemId, boolean>>;
  solo?: Partial<Record<StemId, boolean>>;
}

const PREFS_PREFIX = 'f4c:prefs:';

function loadPrefs(songId: string): SavedPrefs {
  try {
    const raw = localStorage.getItem(PREFS_PREFIX + songId);
    if (!raw) return {};
    const data = JSON.parse(raw) as SavedPrefs;
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

function savePrefs(songId: string, state: EngineState): void {
  try {
    const data: SavedPrefs = {
      tempo: state.tempo,
      pitch: state.pitch,
      master: state.master,
      volumes: state.volumes,
      muted: state.muted,
      solo: state.solo,
    };
    localStorage.setItem(PREFS_PREFIX + songId, JSON.stringify(data));
  } catch {
    /* localStorage may be unavailable */
  }
}

function defaultEngineState(duration: number): EngineState {
  const mixer: MixerState = {
    volumes: { vocals: 1, drums: 1, bass: 1, other: 1 },
    muted: { vocals: false, drums: false, bass: false, other: false },
    solo: { vocals: false, drums: false, bass: false, other: false },
  };
  return {
    ready: false,
    loading: true,
    playing: false,
    tempo: 1,
    pitch: 0,
    master: 0.85,
    ...mixer,
    loopA: null,
    loopB: null,
    loopEnabled: false,
    effectsAvailable: true,
    error: null,
    duration,
    countIn: false,
    countingIn: false,
    countInLeft: null,
  };
}

function useEngineTime(engine: PlayerEngine | null): number {
  const [time, setTime] = useState(0);
  useEffect(() => {
    setTime(0);
    if (!engine) return;
    let pending = 0;
    let lastSet = 0;
    let timer: number | null = null;
    const flush = () => {
      timer = null;
      if (pending !== lastSet) {
        lastSet = pending;
        setTime(pending);
      }
    };
    const unsub = engine.subscribeFrame((t) => {
      pending = t;
      if (timer == null) {
        flush();
        timer = window.setTimeout(flush, 80);
      }
    });
    return () => {
      unsub();
      if (timer != null) window.clearTimeout(timer);
    };
  }, [engine]);
  return time;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Неизвестная ошибка';
}

function TimeRuler({ duration }: { duration: number }) {
  const steps = [2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600];
  const step = steps.find((s) => duration / s <= 9) || 600;
  const ticks: number[] = [];
  for (let t = 0; t <= duration + 0.001; t += step) ticks.push(Math.min(t, duration));
  return (
    <div className="ruler">
      {ticks.map((t, i) => (
        <div
          key={i}
          className={`ruler-tick ${i === 0 ? 'is-first' : ''} ${t >= duration - 0.001 ? 'is-last' : ''}`}
          style={{ left: `${duration > 0 ? (t / duration) * 100 : 0}%` }}
        >
          <span className="ruler-line" />
          {!(i === ticks.length - 1 && t === 0) && <span className="ruler-label">{formatTime(t)}</span>}
        </div>
      ))}
    </div>
  );
}

function RenameModal({
  song,
  onClose,
  onSaved,
}: {
  song: SongDetail;
  onClose: () => void;
  onSaved: (updated: SongDetail) => void;
}) {
  const { notify } = useToast();
  const [title, setTitle] = useState(song.title);
  const [artist, setArtist] = useState(song.artist);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const updated = await api.patchSong(song.id, {
        title: title.trim() || song.title,
        artist: artist.trim() || 'Неизвестный исполнитель',
      });
      onSaved(updated);
      notify('success', 'Название обновлено');
      onClose();
    } catch (err) {
      notify('error', 'Не удалось переименовать трек', errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Информация о треке"
      icon={<Pencil size={19} />}
      onClose={() => !busy && onClose()}
      width={460}
      footer={
        <div className="modal-inline-actions">
          <button className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Отмена
          </button>
          <button className="btn btn--primary" onClick={submit} disabled={busy || !title.trim()}>
            {busy && <Loader2 size={15} className="spin" />}
            Сохранить
          </button>
        </div>
      }
    >
      <label className="field">
        <span className="field-label">Название трека</span>
        <input
          type="text"
          value={title}
          maxLength={160}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          autoFocus
        />
      </label>
      <label className="field" style={{ marginTop: 14 }}>
        <span className="field-label">Исполнитель</span>
        <input
          type="text"
          value={artist}
          maxLength={160}
          onChange={(e) => setArtist(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
      </label>
    </Modal>
  );
}

export default function StudioView({
  song,
  settings,
  health,
  onBack,
  onDetailPatched,
  restartDetailPolling,
  onSongChanged,
  onRefreshHealth,
  onOpenSettings,
}: Props) {
  const { notify } = useToast();
  const [engine, setEngine] = useState<PlayerEngine | null>(null);
  const [engineState, setEngineState] = useState<EngineState | null>(null);
  const [engineReload, setEngineReload] = useState(0);
  const [tab, setTab] = useState<'chords' | 'lyrics'>('chords');
  const [lyricsJob, setLyricsJob] = useState<Job | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [reprocessOpen, setReprocessOpen] = useState(false);
  const [reprocessing, setReprocessing] = useState(false);
  const [warningsDismissed, setWarningsDismissed] = useState(false);
  const [mobilePane, setMobilePane] = useState<'stems' | 'info'>('stems');
  const engineRef = useRef<PlayerEngine | null>(null);
  const notifiedErrorRef = useRef<string | null>(null);

  const stemsKey = song.stems.join(',');
  const ready = song.status === 'ready' && song.stems.length > 0;
  const stems = useMemo(() => STEM_META.filter((s) => song.stems.includes(s.id)), [stemsKey]);
  const duration = song.duration || engineState?.duration || 0;
  const uiTime = useEngineTime(engine);

  // Keep the peaks reference stable across background detail refreshes.
  const peaksCacheRef = useRef<{ key: string; peaks: SongDetail['peaks'] }>({ key: '', peaks: {} });
  const peaksKey = `${song.id}:${stemsKey}`;
  if (peaksCacheRef.current.key !== peaksKey) {
    peaksCacheRef.current = { key: peaksKey, peaks: song.peaks };
  }
  const peaks = peaksCacheRef.current.peaks;

  // ------------------------------------------------------------ player setup
  useEffect(() => {
    if (!ready) {
      setEngine(null);
      setEngineState(null);
      return;
    }
    let alive = true;
    const prefs = loadPrefs(song.id);
    const eng = new PlayerEngine({
      songId: song.id,
      stems: song.stems,
      duration: song.duration,
      bpm: song.analysis?.bpm_exact || song.analysis?.bpm || undefined,
      timeSignature: song.analysis?.time_signature || undefined,
      tempo: prefs.tempo,
      pitch: prefs.pitch,
      master: prefs.master,
      mixer: { volumes: prefs.volumes, muted: prefs.muted, solo: prefs.solo },
    });
    engineRef.current = eng;
    (window as unknown as { __for4chiesEngine?: PlayerEngine }).__for4chiesEngine = eng;
    setEngine(eng);
    setEngineState(eng.getState());
    const off = eng.subscribe(() => {
      if (!alive) return;
      const st = eng.getState();
      setEngineState(st);
      savePrefs(song.id, st);
      if (st.error && notifiedErrorRef.current !== st.error) {
        notifiedErrorRef.current = st.error;
        notify('error', 'Проблема с воспроизведением', st.error);
      }
    });
    eng
      .load()
      .then(() => {
        if (alive) setEngineState(eng.getState());
      })
      .catch((err) => {
        console.error('[studio] player load failed', err);
      });
    return () => {
      alive = false;
      off();
      if (engineRef.current === eng) engineRef.current = null;
      if ((window as unknown as { __for4chiesEngine?: PlayerEngine }).__for4chiesEngine === eng) {
        delete (window as unknown as { __for4chiesEngine?: PlayerEngine }).__for4chiesEngine;
      }
      eng.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song.id, ready, stemsKey, engineReload]);

  // ------------------------------------------------------------ keyboard
  useEffect(() => {
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('.modal-backdrop')) return;
      const eng = engineRef.current;
      if (!eng) return;
      if (e.code === 'Space') {
        e.preventDefault();
        void eng.togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        eng.skip(-5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        eng.skip(5);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ready]);

  // ------------------------------------------------------------ attach to an already running lyrics job
  useEffect(() => {
    const j = song.job;
    if (j && j.kind === 'lyrics' && ['queued', 'running'].includes(j.status)) {
      setLyricsJob((prev) => prev || j);
    }
  }, [song.job?.id]);

  // ------------------------------------------------------------ lyrics job polling
  const lyricsJobId = lyricsJob?.id || null;
  useEffect(() => {
    if (!lyricsJobId) return;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      try {
        const j = await api.getJob(lyricsJobId);
        if (!alive) return;
        setLyricsJob(j);
        if (j.status === 'done') {
          const d = await api.getSong(song.id);
          if (!alive) return;
          onDetailPatched(d);
          onSongChanged();
          onRefreshHealth();
          if (d.lyrics?.lines?.length) {
            notify('success', 'Текст распознан', `Найдено строк: ${d.lyrics.lines.length}`);
          } else if (d.lyrics?.instrumental) {
            notify('info', 'Вокал не обнаружен', d.lyrics.message || 'Похоже, трек инструментальный.');
          } else {
            notify('info', 'Текст не распознан', d.lyrics?.message || 'Попробуйте выбрать модель побольше в настройках.');
          }
          timer = window.setTimeout(() => {
            if (alive) setLyricsJob(null);
          }, 1100);
          return;
        }
        if (j.status === 'error' || j.status === 'cancelled') {
          const d = await api.getSong(song.id).catch(() => null);
          if (d && alive) onDetailPatched(d);
          if (alive) onRefreshHealth();
          if (j.status === 'error') {
            notify('error', 'Не удалось распознать текст', j.error || 'Попробуйте ещё раз или выберите другую модель.');
          }
          timer = window.setTimeout(() => {
            if (alive) setLyricsJob(null);
          }, 1200);
          return;
        }
        timer = window.setTimeout(tick, 800);
      } catch (err) {
        if (!alive) return;
        setLyricsJob(null);
        notify('error', 'Потеряна связь с движком', errorText(err));
      }
    };
    timer = window.setTimeout(tick, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyricsJobId]);

  // ------------------------------------------------------------ actions
  const handleSeek = useCallback((t: number) => {
    const eng = engineRef.current;
    if (eng) void eng.seek(t);
  }, []);

  const handleTogglePlay = useCallback(() => {
    const eng = engineRef.current;
    if (eng) void eng.togglePlay();
  }, []);

  const handleSkip = useCallback((delta: number) => {
    engineRef.current?.skip(delta);
  }, []);

  const handleTempo = useCallback((value: number) => {
    engineRef.current?.setTempo(value);
  }, []);

  const handlePitch = useCallback((value: number) => {
    engineRef.current?.setPitch(value);
  }, []);

  const handleResetFx = useCallback(() => {
    engineRef.current?.resetEffectsSettings();
  }, []);

  const handleMaster = useCallback((value: number) => {
    engineRef.current?.setMaster(value);
  }, []);

  const handleLoopA = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.setLoopA();
  }, []);

  const handleLoopB = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const ok = eng.setLoopB();
    if (!ok) {
      notify('info', 'Точка B должна быть позже точки A', 'Перемотайте дальше по треку и нажмите B ещё раз.');
    }
  }, [notify]);

  const handleToggleLoop = useCallback(() => engineRef.current?.toggleLoop(), []);
  const handleClearLoop = useCallback(() => engineRef.current?.clearLoop(), []);
  const handleToggleCountIn = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.setCountIn(!eng.getState().countIn);
  }, []);

  const startLyrics = useCallback(async () => {
    if (lyricsJob) return;
    try {
      const res = await api.startLyrics(song.id, {
        model: settings.whisper_model,
        language: settings.lyrics_language,
      });
      setLyricsJob(res.job);
      setTab('lyrics');
      setMobilePane('info');
      notify('info', 'Распознаём текст', `Модель ${settings.whisper_model}. Это может занять пару минут.`);
    } catch (err) {
      notify('error', 'Не удалось запустить распознавание', errorText(err));
    }
  }, [lyricsJob, notify, settings.lyrics_language, settings.whisper_model, song.id]);

  const confirmReprocess = async (options: ReprocessOptions) => {
    if (reprocessing) return;
    setReprocessing(true);
    try {
      engineRef.current?.pause();
      const res = await api.reprocessSong(song.id, options);
      setReprocessOpen(false);
      setLyricsJob(null);
      setWarningsDismissed(false);
      setTab('chords');
      onDetailPatched(res.song);
      restartDetailPolling();
      onSongChanged();
      const qualityLabel = options.separation_quality === 'pro' ? ' · стемы: профи' : '';
      notify(
        'info',
        'Запущен повторный разбор трека',
        `Аккорды, стемы${options.lyrics ? ' и текст' : ''} будут обновлены${qualityLabel}.`,
      );
    } catch (err) {
      setReprocessOpen(false);
      notify('error', 'Не удалось запустить обработку', errorText(err));
    } finally {
      setReprocessing(false);
    }
  };

  const onRenameSaved = (updated: SongDetail) => {
    onDetailPatched(updated);
    onSongChanged();
  };

  // ------------------------------------------------------------ derived data
  const semitones = engineState?.pitch || 0;
  const transportState: EngineState = engineState || defaultEngineState(duration);
  if (engineState && duration && Math.abs(transportState.duration - duration) > 0.05) {
    transportState.duration = duration;
  }
  const hasAnySolo = stems.some((s) => engineState?.solo[s.id]);
  const analysis = song.analysis;
  const lyrics: Lyrics | null = song.lyrics;
  const whisperInstalled = useMemo(() => {
    const map: Record<string, boolean> = {};
    health?.models.whisper.models.forEach((m) => {
      map[m.id] = m.installed;
    });
    return map;
  }, [health]);
  const activeChord = useMemo(() => {
    if (!analysis?.chords?.length) return null;
    return analysis.chords.find((c) => uiTime >= c.start && uiTime < c.end) || null;
  }, [analysis, uiTime]);

  // ------------------------------------------------------------ non-ready states
  if (song.status === 'processing' || song.status === 'pending') {
    const job =
      song.job && (song.job.kind === 'process' || ['queued', 'running'].includes(song.job.status))
        ? song.job
        : null;
    return <ProcessingView song={song} job={job} autoLyrics={settings.auto_lyrics} onBack={onBack} />;
  }

  if (song.status === 'error' || !ready) {
    return (
      <>
        <ErrorView song={song} onBack={onBack} onRetry={() => setReprocessOpen(true)} busy={reprocessing} />
        {reprocessOpen && (
          <ReprocessModal
            song={song}
            settings={settings}
            busy={reprocessing}
            onClose={() => !reprocessing && setReprocessOpen(false)}
            onConfirm={confirmReprocess}
          />
        )}
      </>
    );
  }

  return (
    <div className="studio">
      <header className="studio-top">
        <button className="back-btn" onClick={onBack} title="Вернуться в библиотеку" aria-label="Вернуться в библиотеку">
          <ArrowLeft size={20} />
        </button>
        <Cover color={song.color} id={song.id} title={song.title} size="mini" className="studio-cover" />
        <div className="studio-title">
          <h1 title={song.title}>{song.title}</h1>
          <div className="studio-sub">
            <span>{song.artist}</span>
            <span className="dot-sep">·</span>
            <span>{formatDuration(duration)}</span>
          </div>
        </div>
        <div className="studio-chips">
          {analysis?.bpm && (
            <span className="head-chip">
              <Timer size={13} /> {analysis.bpm} BPM
            </span>
          )}
          {analysis?.key && (
            <span className="head-chip">
              <Music2 size={13} /> {transposeKey(analysis.key, semitones)}
              {semitones !== 0 && <em> ({semitones > 0 ? '+' : ''}{semitones})</em>}
            </span>
          )}
          {activeChord && (
            <span className="head-chip head-chip--chord" title="Текущий аккорд">
              <Guitar size={13} /> {transposeChord(activeChord.chord, semitones)}
            </span>
          )}
        </div>
        <div className="studio-actions">
          <button className="icon-btn studio-edit-btn" onClick={() => setRenameOpen(true)} title="Переименовать трек">
            <Pencil size={17} />
          </button>
          <button className="icon-btn studio-reprocess-btn" onClick={() => setReprocessOpen(true)} title="Переобработать трек">
            <RefreshCw size={17} />
          </button>
          <button className="icon-btn studio-settings-btn" onClick={onOpenSettings} title="Настройки">
            <SettingsIcon size={17} />
          </button>
          <button className="btn btn--primary studio-export-btn" onClick={() => setExportOpen(true)}>
            <Download size={16} />
            Экспорт
          </button>
        </div>
      </header>

      <div className="mobile-pane-tabs" role="tablist">
        <button className={mobilePane === 'stems' ? 'is-active' : ''} onClick={() => setMobilePane('stems')}>
          Стемы
        </button>
        <button
          className={mobilePane === 'info' ? 'is-active' : ''}
          onClick={() => {
            setMobilePane('info');
          }}
        >
          Аккорды и текст
        </button>
      </div>

      <div className={`studio-body ${mobilePane === 'info' ? 'mobile-info' : 'mobile-stems'}`}>
        <section className="timeline-panel">
          {engineState?.error && (
            <div className="warning-strip warning-strip--error">
              <AlertTriangle size={16} />
              <div className="warning-strip-text">
                <span>{engineState.error}</span>
              </div>
              <button
                className="btn btn--ghost btn--sm"
                onClick={() => {
                  setEngineReload((n) => n + 1);
                }}
              >
                <RefreshCw size={14} /> Повторить загрузку
              </button>
            </div>
          )}
          {song.warnings.length > 0 && !warningsDismissed && (
            <div className="warning-strip">
              <AlertTriangle size={16} />
              <div className="warning-strip-text">
                {song.warnings.map((w, i) => (
                  <span key={i}>{w}</span>
                ))}
              </div>
              <button className="icon-btn icon-btn--sm" onClick={() => setWarningsDismissed(true)} aria-label="Скрыть уведомление">
                <X size={15} />
              </button>
            </div>
          )}

          <div className="timeline-head">
            <div className="timeline-head-left">
              <span className="eyebrow">Студия · 4 дорожки</span>
              <h2>Стемы и таймлайн</h2>
            </div>
            <div className="timeline-head-right">
              {engineState?.loading && (
                <span className="audio-loading-pill">
                  <Loader2 size={14} className="spin" /> Загружаем аудио…
                </span>
              )}
              <span className="timeline-hint">
                <Info size={13} /> Кликните по волне, чтобы перемотать
              </span>
            </div>
          </div>

          <div className="timeline-scroll">
            <div className="ruler-row">
              <div className="ruler-side">
                <Clock size={13} />
                <span>Таймлайн</span>
              </div>
              <div className="ruler-lane">
                <TimeRuler duration={duration} />
              </div>
            </div>

            <div className="chord-row">
              <div className="chord-side">
                <span className="chord-side-title">
                  <Guitar size={15} />
                  Аккорды
                </span>
                <small>{analysis?.chords?.length ? `${analysis.chords.length} сегментов` : 'нет данных'}</small>
              </div>
              <div className="chord-lane">
                <ChordStrip
                  chords={analysis?.chords || []}
                  duration={duration}
                  currentTime={uiTime}
                  semitones={semitones}
                  onSeek={handleSeek}
                />
              </div>
            </div>

            <div className="stems-list">
              {stems.map((meta) => (
                <StemTrack
                  key={meta.id}
                  meta={meta}
                  peaks={peaks[meta.id] || []}
                  duration={duration}
                  engine={engine}
                  volume={transportState.volumes[meta.id]}
                  muted={transportState.muted[meta.id]}
                  solo={transportState.solo[meta.id]}
                  dimmed={hasAnySolo && !transportState.solo[meta.id]}
                  downbeats={analysis?.downbeats || []}
                  loopA={transportState.loopA}
                  loopB={transportState.loopB}
                  loopEnabled={transportState.loopEnabled}
                  onSeek={handleSeek}
                  onToggleMute={() => engineRef.current?.toggleMute(meta.id)}
                  onToggleSolo={() => engineRef.current?.toggleSolo(meta.id)}
                  onVolume={(v) => engineRef.current?.setVolume(meta.id, v)}
                />
              ))}
            </div>
          </div>

          <div className="timeline-foot">
            <span>
              <kbd>Пробел</kbd> плей / пауза
            </span>
            <span>
              <kbd>←</kbd> <kbd>→</kbd> ±5 секунд
            </span>
            <span>
              <b>M</b> — заглушить, <b>S</b> — соло
            </span>
            <span>
              <b>A</b> / <b>B</b> — повтор фрагмента
            </span>
          </div>
        </section>

        <aside className="inspector">
          <div className="inspector-tabs" role="tablist">
            <button
              className={`inspector-tab ${tab === 'chords' ? 'is-active' : ''}`}
              onClick={() => setTab('chords')}
              role="tab"
              aria-selected={tab === 'chords'}
            >
              <Guitar size={16} />
              Аккорды
              <span className="tab-count">{analysis?.chords?.length || 0}</span>
            </button>
            <button
              className={`inspector-tab ${tab === 'lyrics' ? 'is-active' : ''}`}
              onClick={() => setTab('lyrics')}
              role="tab"
              aria-selected={tab === 'lyrics'}
            >
              <FileText size={16} />
              Текст
              <span className="tab-count">
                {lyricsJob ? <Loader2 size={12} className="spin" /> : lyrics?.lines?.length ? lyrics.lines.length : '—'}
              </span>
            </button>
          </div>
          <div className="inspector-content">
            {tab === 'chords' ? (
              <ChordsPanel
                analysis={analysis}
                duration={duration}
                currentTime={uiTime}
                semitones={semitones}
                onSeek={handleSeek}
                onReprocess={() => setReprocessOpen(true)}
              />
            ) : (
              <LyricsPanel
                lyrics={lyrics}
                currentTime={uiTime}
                isPlaying={transportState.playing}
                activeJob={lyricsJob}
                selectedModel={settings.whisper_model}
                whisperInstalled={whisperInstalled}
                hasVocals={song.stems.includes('vocals')}
                onSeek={handleSeek}
                onStartLyrics={startLyrics}
                onOpenSettings={onOpenSettings}
              />
            )}
          </div>
        </aside>
      </div>

      <Transport
        state={transportState}
        time={uiTime}
        onTogglePlay={handleTogglePlay}
        onSkip={handleSkip}
        onSeek={handleSeek}
        onTempo={handleTempo}
        onPitch={handlePitch}
        onResetFx={handleResetFx}
        onMaster={handleMaster}
        onLoopA={handleLoopA}
        onLoopB={handleLoopB}
        onToggleLoop={handleToggleLoop}
        onClearLoop={handleClearLoop}
        onToggleCountIn={handleToggleCountIn}
      />

      {exportOpen && <ExportModal song={song} settings={settings} onClose={() => setExportOpen(false)} />}
      {renameOpen && <RenameModal song={song} onClose={() => setRenameOpen(false)} onSaved={onRenameSaved} />}
      {reprocessOpen && (
        <ReprocessModal
          song={song}
          settings={settings}
          busy={reprocessing}
          onClose={() => !reprocessing && setReprocessOpen(false)}
          onConfirm={confirmReprocess}
        />
      )}
    </div>
  );
}
