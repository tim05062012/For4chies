import { useEffect, useMemo, useRef } from 'react';
import {
  Clipboard,
  FileText,
  Languages,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { Job, Lyrics } from '../types';
import { languageLabel, WHISPER_MODEL_LABELS } from '../utils';
import { useToast } from './Overlay';

interface Props {
  lyrics: Lyrics | null;
  currentTime: number;
  isPlaying: boolean;
  activeJob: Job | null;
  selectedModel: string;
  whisperInstalled: Record<string, boolean>;
  hasVocals: boolean;
  onSeek: (time: number) => void;
  onStartLyrics: () => void;
  onOpenSettings: () => void;
}

export default function LyricsPanel({
  lyrics,
  currentTime,
  isPlaying,
  activeJob,
  selectedModel,
  whisperInstalled,
  hasVocals,
  onSeek,
  onStartLyrics,
  onOpenSettings,
}: Props) {
  const { notify } = useToast();
  const lines = lyrics?.lines || [];
  const activeIndex = useMemo(() => {
    if (!lines.length) return -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (currentTime >= lines[i].start && currentTime <= lines[i].end + 0.25) return i;
    }
    if (currentTime > lines[lines.length - 1].end) return lines.length - 1;
    return -1;
  }, [lines, currentTime]);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const lastScrolled = useRef(-1);

  useEffect(() => {
    if (!isPlaying || activeIndex < 0 || activeIndex === lastScrolled.current) return;
    lastScrolled.current = activeIndex;
    activeRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [activeIndex, isPlaying]);

  const copyText = async () => {
    if (!lyrics?.text) return;
    try {
      await navigator.clipboard.writeText(lyrics.text);
      notify('success', 'Текст скопирован в буфер обмена');
    } catch {
      notify('error', 'Не удалось скопировать текст');
    }
  };

  if (activeJob) {
    const pct = Math.round(activeJob.progress);
    return (
      <div className="lyrics-panel">
        <div className="lyrics-progress-card">
          <div className="lyrics-progress-icon">
            <Loader2 size={24} className="spin" />
          </div>
          <h3>{activeJob.status === 'queued' ? 'Задача в очереди' : 'Распознаём текст песни'}</h3>
          <p className="lyrics-progress-stage">{activeJob.stage_label}</p>
          <div className="progress-track progress-track--thick">
            <div className="progress-fill" style={{ width: `${Math.max(4, pct)}%` }} />
          </div>
          <div className="lyrics-progress-meta">
            <span>{activeJob.message || 'Идёт распознавание вокала…'}</span>
            <span>{pct}%</span>
          </div>
          <p className="lyrics-progress-note">
            Текст распознаётся по выделенной дорожке вокала. Если модель ещё не загружена, она
            скачается автоматически. Не закрывайте приложение во время обработки.
          </p>
        </div>
      </div>
    );
  }

  const modelTitle = WHISPER_MODEL_LABELS[selectedModel]?.name || selectedModel;
  const modelSize = selectedModel === 'base' ? 145 : selectedModel === 'medium' ? 1530 : 484;
  const modelReady = whisperInstalled[selectedModel] === true;
  const instrumental = lyrics?.instrumental || (lyrics && lines.length === 0);

  const startButton = (label: string, secondary = false) => (
    <button className={`btn ${secondary ? 'btn--ghost' : 'btn--primary'}`} onClick={onStartLyrics}>
      <Sparkles size={16} />
      {label}
    </button>
  );

  if (!lyrics || lines.length === 0) {
    return (
      <div className="lyrics-panel">
        <div className="panel-empty lyrics-empty">
          <div className="panel-empty-icon">
            <FileText size={26} />
          </div>
          <h3>{instrumental ? 'В треке не обнаружен вокал' : 'Текст ещё не распознан'}</h3>
          <p>
            {instrumental
              ? lyrics?.message ||
                'Похоже, это инструментальная композиция. Если вокал всё же есть, попробуйте переобработать трек.'
              : 'For4chies распознает слова по дорожке вокала и синхронизирует каждую строку с плеером.'}
          </p>
          {hasVocals || !instrumental ? (
            <div className="lyrics-empty-actions">
              {startButton(instrumental ? 'Попробовать распознать снова' : 'Распознать текст')}
              <div className="lyrics-model-hint">
                <span>
                  Модель: <b>{modelTitle}</b> · {modelReady ? 'уже установлена' : `~${modelSize} МБ, скачается автоматически`}
                </span>
                <button className="link-btn" onClick={onOpenSettings}>
                  изменить
                </button>
              </div>
            </div>
          ) : (
            <p className="lyrics-no-vocals-note">Сначала нужно разделить трек на стемы.</p>
          )}
        </div>
        {lyrics?.message && lines.length === 0 && !instrumental && (
          <div className="inline-note">{lyrics.message}</div>
        )}
      </div>
    );
  }

  return (
    <div className="lyrics-panel">
      <div className="lyrics-toolbar">
        <div className="lyrics-meta">
          <span className="lyrics-lang">
            <Languages size={14} />
            {languageLabel(lyrics.language)}
            {lyrics.language_probability > 0 && (
              <span className="lyrics-prob">{Math.round(lyrics.language_probability * 100)}%</span>
            )}
          </span>
          <span className="lyrics-model-tag">
            {WHISPER_MODEL_LABELS[lyrics.model]?.name || lyrics.model}
            {lyrics.source === 'vocals' ? ' · вокал' : ' · микс'}
          </span>
        </div>
        <div className="lyrics-actions">
          <button className="icon-btn" title="Скопировать текст" onClick={copyText}>
            <Clipboard size={16} />
          </button>
          <button className="icon-btn" title="Распознать заново с текущей моделью" onClick={onStartLyrics}>
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      <div className="lyrics-lines" role="list">
        {lines.map((line, i) => {
          const isActive = i === activeIndex;
          const isPast = i < activeIndex;
          return (
            <button
              key={`${line.start}-${i}`}
              ref={isActive ? activeRef : undefined}
              className={`lyric-line ${isActive ? 'is-active' : ''} ${isPast ? 'is-past' : ''}`}
              onClick={() => onSeek(Math.max(0, line.start - 0.05))}
              role="listitem"
            >
              <span className="lyric-time">{formatLineTime(line.start)}</span>
              <span className="lyric-text">{line.text}</span>
            </button>
          );
        })}
      </div>

      <div className="lyrics-foot">
        <span>
          {lines.length} {lines.length % 10 === 1 && lines.length % 100 !== 11 ? 'строка' : [2, 3, 4].includes(lines.length % 10) && ![12, 13, 14].includes(lines.length % 100) ? 'строки' : 'строк'} · нажмите на строку для перехода
        </span>
        <button className="link-btn" onClick={onOpenSettings}>
          модель: {modelTitle}
        </button>
      </div>
    </div>
  );
}

function formatLineTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
