import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  CloudDownload,
  Download,
  FileText,
  Guitar,
  HardDrive,
  Layers,
  Library,
  Loader2,
  Mic2,
  Plus,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { IS_MOBILE } from '../api';
import type { Health, SongSummary, UpdaterStatus } from '../types';
import { formatDuration, plural } from '../utils';
import { ConfirmDialog } from './Overlay';
import { Cover, Logo } from './Visuals';

interface Props {
  songs: SongSummary[];
  loading: boolean;
  health: Health | null;
  updater: UpdaterStatus;
  importing: { name: string; percent: number } | null;
  onOpenSong: (id: string) => void;
  onDeleteSong: (song: SongSummary) => Promise<void>;
  onImportFiles: (files: File[]) => void;
  onOpenSettings: () => void;
  onCheckUpdates: () => void;
  onInstallUpdate: () => void;
}

const ACCEPT = 'audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.wma,.aiff,.aif';

function UpdatePill({
  updater,
  onCheck,
  onInstall,
}: {
  updater: UpdaterStatus;
  onCheck: () => void;
  onInstall: () => void;
}) {
  if (updater.state === 'downloaded') {
    return (
      <button className="side-update side-update--ready" onClick={onInstall}>
        <Download size={15} />
        <span>Перезапустить и обновить</span>
      </button>
    );
  }
  if (updater.state === 'downloading') {
    return (
      <div className="side-update side-update--progress">
        <Loader2 size={15} className="spin" />
        <span>Загрузка обновления · {Math.round(updater.percent || 0)}%</span>
      </div>
    );
  }
  if (updater.state === 'available') {
    return (
      <div className="side-update">
        <CloudDownload size={15} />
        <span>Обновление {updater.version ? `v${updater.version}` : ''} найдено…</span>
      </div>
    );
  }
  return (
    <button className="side-version" onClick={onCheck} title="Проверить обновления">
      <span className="side-version-dot" />
      <span>Версия {updater.version || '1.0.0'} · обновления</span>
      <RefreshCw size={13} className={updater.state === 'checking' ? 'spin' : ''} />
    </button>
  );
}

function SongCard({
  song,
  onOpen,
  onDelete,
}: {
  song: SongSummary;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const job = song.job;
  const processing = song.status === 'processing' || (job && ['queued', 'running'].includes(job.status));
  const error = song.status === 'error';
  const progress = job ? Math.round(job.progress) : 0;

  return (
    <article
      className={`song-card ${processing ? 'is-processing' : ''} ${error ? 'is-error' : ''}`}
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <div className="song-card-cover">
        <Cover color={song.color} id={song.id} title={song.title} />
        {!processing && !error && (
          <div className="song-card-play">
            <span>
              <ChevronRight size={20} />
            </span>
          </div>
        )}
        {!processing && (
          <button
            className="song-card-delete"
            title="Удалить трек"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
          >
            <Trash2 size={15} />
          </button>
        )}
        <div className="song-card-duration">{formatDuration(song.duration)}</div>
      </div>

      <div className="song-card-body">
        <div className="song-card-title" title={song.title}>
          {song.title}
        </div>
        <div className="song-card-artist" title={song.artist}>
          {song.artist}
        </div>

        {processing ? (
          <div className="song-card-progress">
            <div className="song-progress-line">
              <span className="song-progress-stage">
                {job?.status === 'queued' ? 'В очереди' : job?.stage_label || 'Обработка…'}
              </span>
              <span className="song-progress-pct">{progress}%</span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.max(3, progress)}%` }} />
            </div>
            <div className="song-progress-msg">{job?.message || 'Локальная обработка на вашем ПК'}</div>
          </div>
        ) : error ? (
          <div className="song-card-error">
            <AlertCircle size={14} />
            <span>{song.error || 'Ошибка обработки'}</span>
          </div>
        ) : (
          <div className="song-card-tags">
            {song.bpm ? (
              <span className="tag">
                <span className="tag-dot tag-dot--violet" />
                {song.bpm} BPM
              </span>
            ) : (
              <span className="tag tag--muted">без BPM</span>
            )}
            {song.key ? (
              <span className="tag">
                <span className="tag-dot tag-dot--cyan" />
                {song.key}
              </span>
            ) : (
              <span className="tag tag--muted">без тональности</span>
            )}
            {song.has_lyrics && (
              <span className="tag tag--icon" title="Текст распознан">
                <FileText size={12} />
              </span>
            )}
            <span className="song-card-stems">{song.stems.length} стема</span>
          </div>
        )}
      </div>
    </article>
  );
}

export default function LibraryView({
  songs,
  loading,
  health,
  updater,
  importing,
  onOpenSong,
  onDeleteSong,
  onImportFiles,
  onOpenSettings,
  onCheckUpdates,
  onInstallUpdate,
}: Props) {
  const [query, setQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<SongSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return songs;
    return songs.filter(
      (s) => s.title.toLowerCase().includes(q) || s.artist.toLowerCase().includes(q),
    );
  }, [songs, query]);

  const processingCount = songs.filter((s) => s.status === 'processing').length;
  const readyCount = songs.filter((s) => s.status === 'ready').length;

  const pickFiles = () => {
    if (IS_MOBILE) {
      onImportFiles([]);
      return;
    }
    inputRef.current?.click();
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleteBusy(true);
    try {
      await onDeleteSong(pendingDelete);
      setPendingDelete(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <Logo />
        </div>

        <button className="btn btn--primary sidebar-import" onClick={pickFiles}>
          <Plus size={18} strokeWidth={2.4} />
          Добавить трек
        </button>

        <div className="sidebar-section-label">Библиотека</div>
        <div className="side-nav-item is-active">
          <Library size={17} />
          <span>Все треки</span>
          <span className="side-nav-count">{songs.length}</span>
        </div>
        {processingCount > 0 && (
          <div className="side-nav-item side-nav-item--quiet">
            <Loader2 size={16} className="spin" />
            <span>В обработке</span>
            <span className="side-nav-count">{processingCount}</span>
          </div>
        )}

        <div className="sidebar-spacer" />

        <div className="free-card">
          <div className="free-card-badge">
            <Sparkles size={13} />
            100% бесплатно
          </div>
          <div className="free-card-title">Вся студия без подписок</div>
          <p>
            Стемы, аккорды, темп и текст. Без лимитов, без регистрации и без облака — треки
            остаются на вашем компьютере.
          </p>
          <div className="free-card-points">
            <span>
              <CheckCircle2 size={13} /> 4 стема в каждом треке
            </span>
            <span>
              <CheckCircle2 size={13} /> Аккорды и BPM
            </span>
            <span>
              <CheckCircle2 size={13} /> Текст с таймкодами
            </span>
          </div>
        </div>

        <button className="side-link" onClick={onOpenSettings}>
          <SettingsIcon size={17} />
          <span>Настройки</span>
        </button>
        <UpdatePill updater={updater} onCheck={onCheckUpdates} onInstall={onInstallUpdate} />

        <div className="side-footer">
          <ShieldCheck size={13} />
          <span>{health?.ffmpeg_ok === false ? 'FFmpeg не найден' : 'Локальная обработка · без сети'}</span>
        </div>
      </aside>

      <main className="library-main">
        <header className="library-head">
          <div>
            <div className="eyebrow">Ваша музыкальная мастерская</div>
            <h1>Моя библиотека</h1>
            <p className="library-sub">
              {songs.length === 0
                ? 'Загрузите первый трек — For4chies разберёт его на инструменты, найдёт аккорды, темп и слова.'
                : `${readyCount} ${plural(readyCount, 'трек готов', 'трека готовы', 'треков готовы')}${processingCount ? ` · ${processingCount} в обработке` : ''} · всё бесплатно и локально`}
            </p>
          </div>
          <div className="library-head-actions">
            {songs.length > 0 && (
              <div className="search-box">
                <Search size={17} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Поиск по трекам"
                  aria-label="Поиск по библиотеке"
                />
                {query && (
                  <button className="search-clear" onClick={() => setQuery('')} aria-label="Очистить поиск">
                    ×
                  </button>
                )}
              </div>
            )}
            <button className="btn btn--ghost mobile-only mobile-settings-btn" onClick={onOpenSettings} aria-label="Настройки" title="Настройки">
              <SettingsIcon size={18} />
            </button>
            <button className="btn btn--primary" onClick={pickFiles}>
              <Upload size={17} />
              <span className="hide-mobile">Импорт аудио</span>
              <span className="show-mobile">Добавить</span>
            </button>
          </div>
        </header>

        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            e.target.value = '';
            if (files.length) onImportFiles(files);
          }}
        />

        {songs.length === 0 && !loading ? (
          <section className="empty-state">
            <div className="empty-visual" aria-hidden="true">
              <div className="empty-ring empty-ring--one" />
              <div className="empty-ring empty-ring--two" />
              <div className="empty-orb">
                <div className="orb-bars">
                  {[34, 62, 88, 48, 72, 96, 54, 78, 40, 64, 30].map((h, i) => (
                    <span key={i} style={{ height: `${h}%`, animationDelay: `${i * 0.09}s` }} />
                  ))}
                </div>
              </div>
              <div className="float-chip float-chip--one">
                <Mic2 size={14} /> Вокал
              </div>
              <div className="float-chip float-chip--two">
                <Guitar size={14} /> Аккорды
              </div>
              <div className="float-chip float-chip--three">
                <FileText size={14} /> Текст
              </div>
            </div>
            <h2>Загрузите трек — остальное сделает For4chies</h2>
            <p className="empty-lead">
              Разделим песню на вокал, ударные, бас и инструменты, определим темп, тональность,
              аккорды и распознаем текст с точными таймкодами.
            </p>
            <div className="empty-actions">
              <button className="btn btn--primary btn--lg" onClick={pickFiles}>
                <Upload size={19} />
                Выбрать аудиофайл
              </button>
              <span className="empty-hint">или перетащите файлы сюда</span>
            </div>
            <div className="formats-line">MP3 · WAV · FLAC · M4A · OGG · OPUS · AAC · WMA</div>

            <div className="feature-grid">
              <div className="feature-card">
                <div className="feature-icon feature-icon--pink">
                  <Layers size={20} />
                </div>
                <div>
                  <h3>Разделение на 4 стема</h3>
                  <p>Нейросеть HTDemucs v4 отделяет вокал, барабаны, бас и остальные инструменты.</p>
                </div>
              </div>
              <div className="feature-card">
                <div className="feature-icon feature-icon--cyan">
                  <Guitar size={20} />
                </div>
                <div>
                  <h3>Аккорды, темп и тональность</h3>
                  <p>Алгоритмы анализа подскажут аккорды, BPM и тональность песни.</p>
                </div>
              </div>
              <div className="feature-card">
                <div className="feature-icon feature-icon--amber">
                  <FileText size={20} />
                </div>
                <div>
                  <h3>Текст с таймкодами</h3>
                  <p>Whisper распознает вокал и синхронизирует каждую строку с плеером.</p>
                </div>
              </div>
              <div className="feature-card">
                <div className="feature-icon feature-icon--violet">
                  <HardDrive size={20} />
                </div>
                <div>
                  <h3>Бесплатно и приватно</h3>
                  <p>Обработка идёт локально. Никаких подписок, лимитов и загрузки треков в облако.</p>
                </div>
              </div>
            </div>
          </section>
        ) : (
          <>
            <div className="library-meta-row">
              <div className="meta-pill">
                <span className="meta-pill-dot" />
                {songs.length} {plural(songs.length, 'трек', 'трека', 'треков')} в библиотеке
              </div>
              <div className="meta-pill meta-pill--quiet">
                <HardDrive size={13} /> Локальное хранилище
              </div>
              {health?.models.whisper.installed ? (
                <div className="meta-pill meta-pill--quiet">
                  <CheckCircle2 size={13} /> Модель текста готова
                </div>
              ) : (
                <div className="meta-pill meta-pill--quiet" title="Модель распознавания текста скачается при первом использовании">
                  <CloudDownload size={13} /> Текст: модель скачается при первом запуске
                </div>
              )}
            </div>

            {loading && songs.length === 0 ? (
              <div className="cards-loading">
                {[0, 1, 2].map((i) => (
                  <div className="song-skeleton" key={i} />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="no-results">
                <Search size={26} />
                <h3>Ничего не найдено</h3>
                <p>Попробуйте изменить запрос или добавьте новый трек.</p>
                <button className="btn btn--ghost" onClick={() => setQuery('')}>
                  Сбросить поиск
                </button>
              </div>
            ) : (
              <div className="songs-grid">
                {filtered.map((song) => (
                  <SongCard
                    key={song.id}
                    song={song}
                    onOpen={() => onOpenSong(song.id)}
                    onDelete={() => setPendingDelete(song)}
                  />
                ))}
                <button className="song-add-card" onClick={pickFiles}>
                  <span className="song-add-icon">
                    <Plus size={24} />
                  </span>
                  <span className="song-add-title">Добавить трек</span>
                  <span className="song-add-hint">Перетащите аудиофайлы или нажмите</span>
                </button>
              </div>
            )}
          </>
        )}

        {importing && (
          <div className="upload-pill">
            <Loader2 size={16} className="spin" />
            <div className="upload-pill-text">
              <span>Загрузка «{importing.name}»</span>
              <div className="progress-track progress-track--thin">
                <div className="progress-fill" style={{ width: `${Math.max(4, importing.percent)}%` }} />
              </div>
            </div>
            <span className="upload-pill-pct">{importing.percent}%</span>
          </div>
        )}
      </main>

      {pendingDelete && (
        <ConfirmDialog
          title="Удалить трек из библиотеки?"
          message={`«${pendingDelete.title}» и все разделённые дорожки, аккорды и текст будут удалены с этого компьютера. Это действие нельзя отменить.`}
          confirmLabel="Удалить трек"
          busy={deleteBusy}
          onConfirm={confirmDelete}
          onCancel={() => !deleteBusy && setPendingDelete(null)}
        />
      )}
    </div>
  );
}
