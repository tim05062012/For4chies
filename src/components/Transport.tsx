import { useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
  Timer,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { EngineState } from '../player';
import { clamp, formatTime } from '../utils';

interface Props {
  state: EngineState;
  time: number;
  onTogglePlay: () => void;
  onSkip: (delta: number) => void;
  onSeek: (time: number) => void;
  onTempo: (value: number) => void;
  onPitch: (value: number) => void;
  onResetFx: () => void;
  onMaster: (value: number) => void;
  onLoopA: () => void;
  onLoopB: () => void;
  onToggleLoop: () => void;
  onClearLoop: () => void;
  onToggleCountIn: () => void;
}

export default function Transport({
  state,
  time,
  onTogglePlay,
  onSkip,
  onSeek,
  onTempo,
  onPitch,
  onResetFx,
  onMaster,
  onLoopA,
  onLoopB,
  onToggleLoop,
  onClearLoop,
  onToggleCountIn,
}: Props) {
  const duration = state.duration || 0;
  const [scrub, setScrub] = useState<number | null>(null);
  const scrubbingRef = useRef(false);
  const shownTime = scrub != null ? scrub : time;
  const hasLoopPoints = state.loopA != null && state.loopB != null;
  const loopActive = hasLoopPoints && state.loopEnabled;
  const fxChanged = state.tempo !== 1 || state.pitch !== 0;
  const lastVolume = useRef(0.85);

  const commitScrub = () => {
    if (scrub != null) onSeek(scrub);
    scrubbingRef.current = false;
    setScrub(null);
  };

  return (
    <footer className="transport">
      <div className="transport-seek-row">
        <div className="transport-seek-wrap">
          <div
            className="transport-seek-fill"
            style={{ width: `${duration > 0 ? clamp((shownTime / duration) * 100, 0, 100) : 0}%` }}
          />
          <input
            type="range"
            className="transport-seek"
            min={0}
            max={Math.max(1, duration)}
            step={0.05}
            value={scrub != null ? scrub : clamp(time, 0, duration || 1)}
            aria-label="Перемотка"
            onPointerDown={() => {
              scrubbingRef.current = true;
            }}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (scrubbingRef.current) {
                setScrub(val);
              } else {
                setScrub(val);
                onSeek(val);
                window.setTimeout(() => setScrub(null), 0);
              }
            }}
            onPointerUp={commitScrub}
            onPointerCancel={commitScrub}
            onKeyUp={(e) => {
              if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') {
                commitScrub();
              }
            }}
          />
        </div>
      </div>

      <div className="transport-main">
        <div className="transport-left">
          <button
            className="transport-skip"
            onClick={() => onSkip(-5)}
            title="Назад на 5 секунд (←)"
            aria-label="Назад на 5 секунд"
          >
            <SkipBack size={20} />
          </button>
          <button
            className={`transport-play ${state.playing ? 'is-playing' : ''}`}
            onClick={onTogglePlay}
            disabled={!state.ready || !!state.error}
            title={state.playing ? 'Пауза (Пробел)' : 'Играть (Пробел)'}
            aria-label={state.playing ? 'Пауза' : 'Играть'}
          >
            {state.playing ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" style={{ marginLeft: 2 }} />}
          </button>
          <button
            className="transport-skip"
            onClick={() => onSkip(5)}
            title="Вперёд на 5 секунд (→)"
            aria-label="Вперёд на 5 секунд"
          >
            <SkipForward size={20} />
          </button>
          <div className="transport-time">
            <span className="transport-time-now">{formatTime(shownTime)}</span>
            <span className="transport-time-sep">/</span>
            <span className="transport-time-total">{formatTime(duration)}</span>
          </div>
          <button
            className={`chip-btn countin-toggle ${state.countIn ? 'is-on chip-btn--cyan' : ''}`}
            onClick={onToggleCountIn}
            title={
              state.countIn
                ? 'Обратный отсчёт включён: перед стартом с начала песни прозвучит 4 удара в темпе трека (нажмите, чтобы выключить)'
                : 'Включить обратный отсчёт перед началом песни (4 удара в темпе трека)'
            }
            aria-pressed={state.countIn}
          >
            <Timer size={15} />
            <span className="chip-btn-label">Отсчёт</span>
          </button>
          {state.countingIn && (
            <div className="countin-badge" role="status" aria-live="assertive">
              <span className="countin-num">{state.countInLeft ?? ''}</span>
              <span className="countin-text">Отсчёт</span>
            </div>
          )}
        </div>

        <div className="transport-loop">
          <button
            className={`chip-btn ${loopActive ? 'is-on chip-btn--amber' : ''}`}
            onClick={onToggleLoop}
            disabled={!hasLoopPoints}
            title={hasLoopPoints ? 'Включить/выключить повтор A–B' : 'Сначала задайте точки A и B'}
          >
            <Repeat size={15} />
            <span className="chip-btn-label">Повтор</span>
          </button>
          <div className={`loop-points ${loopActive ? 'is-active' : ''}`}>
            <button
              className={`loop-point ${state.loopA != null ? 'is-set' : ''}`}
              onClick={onLoopA}
              title="Поставить точку A в текущей позиции"
            >
              <span>A</span>
              <em>{state.loopA != null ? formatTime(state.loopA) : '—'}</em>
            </button>
            <span className="loop-arrow">→</span>
            <button
              className={`loop-point ${state.loopB != null ? 'is-set' : ''}`}
              onClick={onLoopB}
              title="Поставить точку B в текущей позиции"
            >
              <span>B</span>
              <em>{state.loopB != null ? formatTime(state.loopB) : '—'}</em>
            </button>
            {(state.loopA != null || state.loopB != null) && (
              <button className="loop-clear" onClick={onClearLoop} title="Сбросить повтор A–B" aria-label="Сбросить повтор">
                ×
              </button>
            )}
          </div>
        </div>

        <div className="transport-right">
          <div className="volume-control" title="Общая громкость">
            <button
              className="transport-icon-btn"
              onClick={() => {
                if (state.master > 0) {
                  lastVolume.current = state.master;
                  onMaster(0);
                } else {
                  onMaster(lastVolume.current || 0.85);
                }
              }}
              aria-label={state.master > 0 ? 'Выключить звук' : 'Включить звук'}
            >
              {state.master > 0 ? <Volume2 size={18} /> : <VolumeX size={18} />}
            </button>
            <input
              type="range"
              className="mini-range"
              min={0}
              max={1}
              step={0.01}
              value={state.master}
              onChange={(e) => onMaster(Number(e.target.value))}
              aria-label="Общая громкость"
              style={{ '--fill': `${state.master * 100}%` } as CSSProperties}
            />
          </div>

          <div className="fx-group">
            <div className="fx-control">
              <span className="fx-label">Темп</span>
              <div className="stepper">
                <button onClick={() => onTempo(state.tempo - 0.05)} disabled={state.tempo <= 0.5} aria-label="Замедлить">
                  −
                </button>
                <button
                  className="stepper-value"
                  onClick={() => onTempo(1)}
                  title="Сбросить темп к 1.00×"
                >
                  {state.tempo.toFixed(2)}×
                </button>
                <button onClick={() => onTempo(state.tempo + 0.05)} disabled={state.tempo >= 1.5} aria-label="Ускорить">
                  +
                </button>
              </div>
            </div>
            <div className="fx-control" title={state.effectsAvailable ? 'Транспонирование без изменения темпа' : 'Аудио-эффекты недоступны в этой среде'}>
              <span className="fx-label">Тональность</span>
              <div className="stepper">
                <button
                  onClick={() => onPitch(state.pitch - 1)}
                  disabled={!state.effectsAvailable || state.pitch <= -6}
                  aria-label="Понизить на полутон"
                >
                  −
                </button>
                <button
                  className="stepper-value"
                  onClick={() => onPitch(0)}
                  title="Сбросить транспонирование"
                  disabled={!state.effectsAvailable}
                >
                  {state.pitch > 0 ? `+${state.pitch}` : state.pitch}
                </button>
                <button
                  onClick={() => onPitch(state.pitch + 1)}
                  disabled={!state.effectsAvailable || state.pitch >= 6}
                  aria-label="Повысить на полутон"
                >
                  +
                </button>
              </div>
            </div>
            <button
              className={`transport-reset ${fxChanged ? 'is-visible' : ''}`}
              onClick={onResetFx}
              disabled={!fxChanged}
              title="Сбросить темп и тональность"
            >
              <RotateCcw size={15} />
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}
