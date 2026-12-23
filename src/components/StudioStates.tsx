import {
  AlertTriangle,
  ArrowLeft,
  Check,
  FileText,
  Guitar,
  Layers,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { IS_MOBILE } from '../api';
import type { Job, SongDetail } from '../types';
import { formatDuration } from '../utils';
import { Cover } from './Visuals';

export function ProcessingView({
  song,
  job,
  autoLyrics,
  onBack,
}: {
  song: SongDetail;
  job: Job | null;
  autoLyrics: boolean;
  onBack: () => void;
}) {
  const progress = Math.round(job?.progress || 0);
  const stage = job?.stage_key || 'queued';
  const queued = !job || job.status === 'queued' || stage === 'queued';
  const steps = [
    {
      key: 'analysis',
      title: 'Анализ гармонии',
      desc: 'Темп, тональность и аккорды',
      icon: Guitar,
      color: '#22d3ee',
    },
    {
      key: 'separation',
      title: 'Разделение на стемы',
      desc: 'Вокал, ударные, бас и другое',
      icon: Layers,
      color: '#ff5f8f',
    },
    {
      key: 'lyrics',
      title: 'Распознавание текста',
      desc: 'Слова с точными таймкодами',
      icon: FileText,
      color: '#ffb648',
    },
  ];
  const order = steps.map((s) => s.key);
  const activeIdx = order.indexOf(stage);

  const stepState = (key: string): 'done' | 'active' | 'pending' | 'off' => {
    if (key === 'lyrics' && !autoLyrics) return 'off';
    if (stage === key) return 'active';
    if (activeIdx >= 0 && activeIdx > order.indexOf(key)) return 'done';
    return 'pending';
  };

  const radius = 58;
  const circ = 2 * Math.PI * radius;
  const dash = (Math.max(0, Math.min(100, progress)) / 100) * circ;
  const title = queued ? 'Трек в очереди' : stage === 'lyrics' ? 'Распознаём текст песни' : stage === 'separation' ? 'Разделяем трек на инструменты' : stage === 'analysis' ? 'Анализируем гармонию' : 'Разбираем трек';
  const message = job?.message || (queued ? 'Задача начнётся автоматически через несколько секунд' : 'Идёт локальная обработка…');

  return (
    <div className="state-screen">
      <div
        className="state-bg"
        style={{ background: `radial-gradient(60% 60% at 50% 35%, ${song.color[0]}33, transparent 70%), radial-gradient(45% 45% at 75% 70%, ${song.color[1]}22, transparent 70%)` }}
      />
      <button className="btn btn--ghost state-back" onClick={onBack}>
        <ArrowLeft size={16} /> В библиотеку
      </button>
      <div className="processing-card">
        <div className="processing-cover-wrap">
          <Cover color={song.color} id={song.id} title={song.title} size="hero" className="processing-cover" />
          <div className="processing-cover-info">
            <div className="eyebrow">Локальная обработка</div>
            <h1>{song.title}</h1>
            <p>
              {song.artist} · {formatDuration(song.duration)}
            </p>
          </div>
        </div>

        <div className="processing-main">
          <div className="ring-wrap">
            <svg width="152" height="152" viewBox="0 0 152 152" className="ring-svg">
              <defs>
                <linearGradient id="f4c-ring-grad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#8b6cff" />
                  <stop offset="55%" stopColor="#5b8cff" />
                  <stop offset="100%" stopColor="#22d3ee" />
                </linearGradient>
              </defs>
              <circle cx="76" cy="76" r={radius} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="9" />
              <circle
                cx="76"
                cy="76"
                r={radius}
                fill="none"
                stroke="url(#f4c-ring-grad)"
                strokeWidth="9"
                strokeLinecap="round"
                strokeDasharray={`${dash} ${circ - dash}`}
                transform="rotate(-90 76 76)"
                className="ring-progress"
              />
            </svg>
            <div className="ring-center">
              <span className="ring-pct">{queued ? '…' : `${progress}%`}</span>
              <span className="ring-label">{queued ? 'ожидание' : 'готово'}</span>
            </div>
          </div>

          <div className="processing-status">
            <h2>{title}</h2>
            <p className="processing-msg">{message}</p>
            <div className="progress-track progress-track--thick">
              <div className="progress-fill progress-fill--animated" style={{ width: `${Math.max(3, queued ? 4 : progress)}%` }} />
            </div>
            {song.analysis && (
              <div className="processing-teaser">
                <span className="processing-teaser-label">Уже определено:</span>
                {song.analysis.bpm && <span className="tag">{song.analysis.bpm} BPM</span>}
                <span className="tag">{song.analysis.key}</span>
                <span className="tag">{song.analysis.chords.length} аккордов</span>
              </div>
            )}
          </div>
        </div>

        <div className="processing-steps">
          {steps.map((step) => {
            const st = stepState(step.key);
            const Icon = step.icon;
            return (
              <div key={step.key} className={`process-step process-step--${st}`}>
                <div className="process-step-icon" style={{ color: st === 'pending' || st === 'off' ? undefined : step.color }}>
                  {st === 'done' ? <Check size={18} /> : st === 'active' ? <Loader2 size={18} className="spin" /> : <Icon size={18} />}
                </div>
                <div className="process-step-text">
                  <span className="process-step-title">{step.title}</span>
                  <span className="process-step-desc">
                    {st === 'off' ? 'Выключено в настройках — можно сделать вручную позже' : step.desc}
                  </span>
                </div>
                <span className={`process-step-state process-step-state--${st}`}>
                  {st === 'done' ? 'готово' : st === 'active' ? 'сейчас' : st === 'off' ? 'пропуск' : 'ожидает'}
                </span>
              </div>
            );
          })}
        </div>

        <div className="processing-note">
          <ShieldCheck size={16} />
          <span>
            {IS_MOBILE
              ? 'Всё происходит прямо на телефоне: аудио никуда не загружается. При первом запуске скачаются веса моделей (разделение ~166 МБ и текст ~148 МБ), дальше всё работает офлайн.'
              : 'Всё происходит на вашем компьютере: аудио не загружается в интернет. Первый раз моделям может понадобиться скачать веса (текст — около 484 МБ), дальше всё работает офлайн.'}
          </span>
        </div>
      </div>
    </div>
  );
}

export function ErrorView({
  song,
  onBack,
  onRetry,
  busy,
}: {
  song: SongDetail;
  onBack: () => void;
  onRetry: () => void;
  busy?: boolean;
}) {
  return (
    <div className="state-screen">
      <button className="btn btn--ghost state-back" onClick={onBack}>
        <ArrowLeft size={16} /> В библиотеку
      </button>
      <div className="error-card">
        <div className="error-icon">
          <AlertTriangle size={28} />
        </div>
        <div className="eyebrow">Не удалось завершить обработку</div>
        <h1>{song.title}</h1>
        <p className="error-text">{song.error || 'Произошла неизвестная ошибка при обработке трека.'}</p>
        <p className="error-hint">
          Исходный аудиофайл сохранён в библиотеке. Попробуйте запустить разбор ещё раз — часто ошибка
          вызвана временной нехваткой памяти или антивирусом, проверяющим файлы модели.
        </p>
        {song.warnings.length > 0 && (
          <div className="error-warnings">
            {song.warnings.map((w, i) => (
              <span key={i}>{w}</span>
            ))}
          </div>
        )}
        <div className="error-actions">
          <button className="btn btn--primary" onClick={onRetry} disabled={busy}>
            {busy ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
            {busy ? 'Запускаем…' : 'Попробовать снова'}
          </button>
          <button className="btn btn--ghost" onClick={onBack}>
            Назад в библиотеку
          </button>
        </div>
      </div>
    </div>
  );
}
