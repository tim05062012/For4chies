import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Guitar, Info, LayoutGrid, ListMusic, Music2, RefreshCw, Timer } from 'lucide-react';
import type { Analysis, ChordSource, ChordView } from '../types';
import { formatTime, transposeChord, transposeKey } from '../utils';
import SongsterrSheet from './SongsterrSheet';

const SOURCE_LABELS: Record<string, string> = {
  mix: 'весь микс',
  other: 'гитара и клавиши',
  bass: 'бас',
  vocals: 'вокал',
};

function storedView(): ChordView {
  try {
    return localStorage.getItem('f4c:chordView') === 'songsterr' ? 'songsterr' : 'chords';
  } catch {
    return 'chords';
  }
}

interface Props {
  analysis: Analysis | null;
  duration: number;
  currentTime: number;
  semitones: number;
  onSeek: (time: number) => void;
  onReprocess: () => void;
}

function semitoneLabel(n: number): string {
  if (n === 0) return 'исходная тональность';
  const abs = Math.abs(n);
  const word = abs % 10 === 1 && abs % 100 !== 11 ? 'полутон' : abs % 10 >= 2 && abs % 10 <= 4 && (abs % 100 < 12 || abs % 100 > 14) ? 'полутона' : 'полутонов';
  return `${n > 0 ? '+' : ''}${n} ${word}`;
}

export default function ChordsPanel({
  analysis,
  duration,
  currentTime,
  semitones,
  onSeek,
  onReprocess,
}: Props) {
  const [view, setView] = useState<ChordView>(storedView);
  const changeView = (next: ChordView) => {
    setView(next);
    try {
      localStorage.setItem('f4c:chordView', next);
    } catch {
      /* ignore */
    }
  };

  const chords = analysis?.chords || [];
  const activeIndex = useMemo(() => {
    if (!chords.length) return -1;
    for (let i = chords.length - 1; i >= 0; i--) {
      if (currentTime >= chords[i].start && currentTime < chords[i].end) return i;
    }
    if (currentTime >= chords[chords.length - 1].end) return chords.length - 1;
    return -1;
  }, [chords, currentTime]);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const lastAutoScroll = useRef(-1);

  useEffect(() => {
    if (activeIndex < 0 || activeIndex === lastAutoScroll.current) return;
    lastAutoScroll.current = activeIndex;
    const el = activeRef.current;
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeIndex]);

  if (!analysis) {
    return (
      <div className="panel-empty">
        <div className="panel-empty-icon">
          <Guitar size={26} />
        </div>
        <h3>Аккорды пока не определены</h3>
        <p>Запустите разбор заново — модель аккордов обработает трек и построит последовательность.</p>
        <button className="btn btn--ghost" onClick={onReprocess}>
          <RefreshCw size={15} /> Переобработать трек
        </button>
      </div>
    );
  }

  const current = activeIndex >= 0 ? chords[activeIndex] : null;
  const next = activeIndex >= 0 && activeIndex + 1 < chords.length ? chords[activeIndex + 1] : null;
  const currentLabel = current ? transposeChord(current.chord, semitones) : '—';
  const nextLabel = next ? transposeChord(next.chord, semitones) : null;
  const keyShown = transposeKey(analysis.key, semitones);
  const progressInChord = current
    ? Math.max(0, Math.min(1, (currentTime - current.start) / Math.max(0.05, current.end - current.start)))
    : 0;
  const source: ChordSource | string = analysis.chord_source || 'mix';

  return (
    <div className="chords-panel">
      <div className="chord-view-switch" role="tablist" aria-label="Вид аккордов">
        <button
          className={view === 'chords' ? 'is-active' : ''}
          onClick={() => changeView('chords')}
          role="tab"
          aria-selected={view === 'chords'}
        >
          <ListMusic size={15} /> Только аккорды
        </button>
        <button
          className={view === 'songsterr' ? 'is-active' : ''}
          onClick={() => changeView('songsterr')}
          role="tab"
          aria-selected={view === 'songsterr'}
        >
          <LayoutGrid size={15} /> Как в Songsterr
        </button>
      </div>

      <div className="now-card">
        <div className="now-card-top">
          <span className="eyebrow">
            <span className={`live-dot ${current ? 'is-on' : ''}`} />
            {current ? 'Сейчас звучит' : 'Аккорд'}
          </span>
          {semitones !== 0 && <span className="transpose-chip">Транспонировано: {semitoneLabel(semitones)}</span>}
        </div>
        <div className="now-chord-row">
          <div className={`now-chord ${current ? '' : 'is-empty'}`}>{currentLabel}</div>
          <div className="now-next">
            {nextLabel ? (
              <>
                <span className="now-next-label">Далее</span>
                <span className="now-next-chord">{nextLabel}</span>
              </>
            ) : (
              <span className="now-next-label">{current ? 'Финал фрагмента' : 'Нажмите ▶'}</span>
            )}
          </div>
        </div>
        <div className="now-progress">
          <div className="now-progress-fill" style={{ width: `${progressInChord * 100}%` }} />
        </div>
        <div className="now-times">
          <span>{current ? formatTime(current.start) : '—'}</span>
          <span>{current ? formatTime(current.end) : '—'}</span>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-icon stat-icon--violet">
            <Timer size={16} />
          </div>
          <div>
            <div className="stat-label">Темп</div>
            <div className="stat-value">
              {analysis.bpm ? `${analysis.bpm} BPM` : '—'}
              {analysis.bpm_exact && analysis.bpm && Math.abs(analysis.bpm_exact - analysis.bpm) > 0.6 && (
                <span className="stat-extra">≈{analysis.bpm_exact.toFixed(1)}</span>
              )}
            </div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-icon stat-icon--cyan">
            <Music2 size={16} />
          </div>
          <div>
            <div className="stat-label">Тональность</div>
            <div className="stat-value">
              {keyShown}
              <span className="stat-extra">{analysis.key_name_ru.replace(/^[^ ]+ /, '')}</span>
            </div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-icon stat-icon--amber">
            <Activity size={16} />
          </div>
          <div>
            <div className="stat-label">Размер</div>
            <div className="stat-value">{analysis.time_signature}/4</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-icon stat-icon--pink">
            <Guitar size={16} />
          </div>
          <div>
            <div className="stat-label">Аккордов</div>
            <div className="stat-value">{chords.length}</div>
          </div>
        </div>
      </div>

      {chords.length === 0 ? (
        <div className="panel-empty panel-empty--small">
          <div className="panel-empty-icon">
            <Guitar size={24} />
          </div>
          <h3>В треке не найдено аккордов</h3>
          <p>Возможно, это ритм без гармонии или запись очень тихая. Попробуйте переобработать трек.</p>
        </div>
      ) : view === 'songsterr' ? (
        <div className="chord-list-section">
          <div className="section-title-row">
            <span className="section-title">Сетка аккордов по тактам</span>
            <span className="section-hint">как в Songsterr · нажмите на долю</span>
          </div>
          <SongsterrSheet
            analysis={analysis}
            chords={chords}
            duration={duration}
            currentTime={currentTime}
            semitones={semitones}
            onSeek={onSeek}
          />
        </div>
      ) : (
        <div className="chord-list-section">
          <div className="section-title-row">
            <span className="section-title">Последовательность аккордов</span>
            <span className="section-hint">нажмите, чтобы перейти</span>
          </div>
          <div className="chord-list" role="list">
            {chords.map((seg, i) => {
              const isActive = i === activeIndex;
              const isPast = i < activeIndex;
              const label = transposeChord(seg.chord, semitones);
              return (
                <button
                  key={`${seg.start}-${i}`}
                  ref={isActive ? activeRef : undefined}
                  className={`chord-item ${isActive ? 'is-active' : ''} ${isPast ? 'is-past' : ''}`}
                  onClick={() => onSeek(seg.start + 0.01)}
                  role="listitem"
                >
                  <span className="chord-item-index">{String(i + 1).padStart(2, '0')}</span>
                  <span className="chord-item-name">{label}</span>
                  <span className="chord-item-time">
                    {formatTime(seg.start)} – {formatTime(seg.end)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="model-note">
        <Info size={14} />
        <span>
          {analysis.chord_model}
          {analysis.chord_fallback ? ' · резервный метод' : ''}. Партия: {SOURCE_LABELS[source] || source}. Аккорды
          транспонируются вместе с тональностью.
        </span>
      </div>
    </div>
  );
}

