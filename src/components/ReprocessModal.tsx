import { useState } from 'react';
import { Layers, Loader2, RefreshCw, SlidersHorizontal } from 'lucide-react';
import type { ChordSource, ReprocessOptions, SeparationQuality, Settings, SongDetail } from '../types';
import { Modal } from './Overlay';

interface Props {
  song: SongDetail;
  settings: Settings;
  busy: boolean;
  onClose: () => void;
  onConfirm: (options: ReprocessOptions) => void;
}

const QUALITY_OPTIONS: { id: SeparationQuality; title: string; hint: string }[] = [
  {
    id: 'standard',
    title: 'Стандарт',
    hint: 'Один проход HTDemucs с перекрытием 25% — быстрее всего.',
  },
  {
    id: 'pro',
    title: 'Профи',
    hint: 'На ПК — два сдвига и перекрытие 50%, на Android — перекрытие 50% (примерно в 1,5 раза больше фрагментов). Границы стемов чище, обработка дольше.',
  },
];

const SOURCE_OPTIONS: { id: ChordSource; title: string; hint: string }[] = [
  { id: 'mix', title: 'Весь микс', hint: 'Аккорды и темп по исходной песне (быстро, без ожидания стемов).' },
  { id: 'other', title: 'Гитара и клавиши', hint: 'Стем «Другое»: гитары, клавиши, синты.' },
  { id: 'bass', title: 'Бас', hint: 'Стем бас-гитары: корни аккордов и партия баса.' },
  { id: 'vocals', title: 'Вокал', hint: 'Стем вокала: гармония по мелодии голоса.' },
];

export default function ReprocessModal({ song, settings, busy, onClose, onConfirm }: Props) {
  const defaultQuality: SeparationQuality = settings.separation_quality === 'pro' ? 'pro' : 'standard';
  const defaultSource: ChordSource =
    settings.chord_source === 'other' || settings.chord_source === 'bass' || settings.chord_source === 'vocals'
      ? settings.chord_source
      : 'mix';
  const [lyrics, setLyrics] = useState(!!settings.auto_lyrics);
  const [quality, setQuality] = useState<SeparationQuality>(defaultQuality);
  const [source, setSource] = useState<ChordSource>(defaultSource);

  const submit = () => {
    if (busy) return;
    onConfirm({
      lyrics,
      whisper_model: settings.whisper_model,
      language: settings.lyrics_language,
      separation_quality: quality,
      chord_source: source,
    });
  };

  return (
    <Modal
      title="Разбор трека заново"
      subtitle={`«${song.title}» — выберите качество стемов и партию для аккордов`}
      icon={<RefreshCw size={20} />}
      onClose={() => !busy && onClose()}
      width={640}
      footer={
        <div className="modal-inline-actions">
          <button className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Отмена
          </button>
          <button className="btn btn--primary" onClick={submit} disabled={busy}>
            {busy ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
            {busy ? 'Запускаем…' : 'Запустить разбор'}
          </button>
        </div>
      }
    >
      <div className="reprocess-form">
        <section className="reprocess-section">
          <div className="reprocess-head">
            <SlidersHorizontal size={15} />
            <div>
              <h3>Разбор стемов</h3>
              <p>
                Профи: на ПК — два сдвига и перекрытие 50%, на Android — перекрытие 50% (примерно в 1,5 раза больше
                фрагментов). Границы стемов чище, но обработка занимает больше времени.
              </p>
            </div>
          </div>
          <div className="reprocess-options">
            {QUALITY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`reprocess-option ${quality === opt.id ? 'is-selected' : ''}`}
                onClick={() => setQuality(opt.id)}
                aria-pressed={quality === opt.id}
              >
                <span className="radio-dot">{quality === opt.id && <span />}</span>
                <span className="reprocess-option-text">
                  <span className="reprocess-option-title">{opt.title}</span>
                  <span className="reprocess-option-hint">{opt.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="reprocess-section">
          <div className="reprocess-head">
            <Layers size={15} />
            <div>
              <h3>Партия для аккордов и темпа</h3>
              <p>Для выбранной партии сначала разделяются стемы, затем аккорды и темп считаются по её дорожке.</p>
            </div>
          </div>
          <div className="reprocess-options reprocess-options--grid">
            {SOURCE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`reprocess-option ${source === opt.id ? 'is-selected' : ''}`}
                onClick={() => setSource(opt.id)}
                aria-pressed={source === opt.id}
              >
                <span className="radio-dot">{source === opt.id && <span />}</span>
                <span className="reprocess-option-text">
                  <span className="reprocess-option-title">{opt.title}</span>
                  <span className="reprocess-option-hint">{opt.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        <button
          type="button"
          className={`toggle-row ${lyrics ? 'is-on' : ''}`}
          onClick={() => setLyrics((v) => !v)}
          aria-pressed={lyrics}
        >
          <span className="toggle-switch">
            <span />
          </span>
          <span className="toggle-text">
            <span className="toggle-title">Распознавать текст песни</span>
            <span className="toggle-hint">
              Модель: {settings.whisper_model} · язык: {settings.lyrics_language === 'auto' ? 'авто' : settings.lyrics_language}
            </span>
          </span>
        </button>
      </div>
    </Modal>
  );
}
