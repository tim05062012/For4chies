import { useState } from 'react';
import { Check, Download, FileArchive, Loader2, Music2, Volume2 } from 'lucide-react';
import { api, exportDownloadUrl, IS_MOBILE } from '../api';
import type { Settings, SongDetail, StemId } from '../types';
import { STEM_META } from '../utils';
import { Modal, useToast } from './Overlay';

interface Props {
  song: SongDetail;
  settings: Settings;
  onClose: () => void;
}

const FORMATS: { id: 'wav' | 'mp3' | 'flac'; title: string; hint: string }[] = [
  { id: 'wav', title: 'WAV', hint: 'Без потерь · 16 бит' },
  { id: 'mp3', title: 'MP3', hint: '320 kbps · компактно' },
  { id: 'flac', title: 'FLAC', hint: 'Без потерь · со сжатием' },
];

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Неизвестная ошибка';
}

export default function ExportModal({ song, settings, onClose }: Props) {
  const { notify } = useToast();
  const availableFormats = IS_MOBILE ? FORMATS.filter((f) => f.id === 'wav') : FORMATS;
  const [format, setFormat] = useState<'wav' | 'mp3' | 'flac'>(
    IS_MOBILE
      ? 'wav'
      : ((['wav', 'mp3', 'flac'].includes(settings.export_format) ? settings.export_format : 'wav') as 'wav' | 'mp3' | 'flac'),
  );
  const [mode, setMode] = useState<'mix' | 'stems'>('mix');
  const [selected, setSelected] = useState<Record<StemId, boolean>>({
    vocals: true, drums: true, bass: true, other: true,
  });
  const [volumes, setVolumes] = useState<Record<StemId, number>>({
    vocals: 1, drums: 1, bass: 1, other: 1,
  });
  const [busy, setBusy] = useState(false);

  const available = STEM_META.filter((s) => song.stems.includes(s.id));
  const chosen = available.filter((s) => selected[s.id]);

  const toggle = (id: StemId) => setSelected((prev) => ({ ...prev, [id]: !prev[id] }));

  const runExport = async () => {
    if (!chosen.length || busy) return;
    setBusy(true);
    try {
      const result = await api.exportSong(song.id, {
        format,
        mode,
        stems: chosen.map((s) => ({ id: s.id, volume: mode === 'mix' ? volumes[s.id] : 1 })),
      });
      const bridge = window.for4chies;
      if (bridge?.saveExport) {
        const saved = await bridge.saveExport({ sourcePath: result.path, defaultName: result.filename });
        if (saved.saved) {
          notify('success', 'Экспорт сохранён', saved.path ? result.filename : undefined);
          onClose();
        } else {
          notify('info', 'Сохранение отменено');
        }
      } else {
        const a = document.createElement('a');
        a.href = exportDownloadUrl(result.filename);
        a.download = result.filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        notify('success', 'Экспорт готов', result.filename);
        onClose();
      }
    } catch (err) {
      notify('error', 'Не удалось выполнить экспорт', errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Экспорт"
      subtitle={`«${song.title}» · выберите формат и состав файлов`}
      icon={<Download size={20} />}
      onClose={() => !busy && onClose()}
      width={590}
    >
      <div className="export-section">
        <div className="export-label">Что экспортируем</div>
        <div className="export-mode-grid">
          <button
            className={`export-mode-card ${mode === 'mix' ? 'is-selected' : ''}`}
            onClick={() => setMode('mix')}
          >
            <span className="export-mode-icon"><Music2 size={19} /></span>
            <span className="export-mode-title">Микс</span>
            <span className="export-mode-hint">Один файл из выбранных дорожек с вашими громкостями</span>
            {mode === 'mix' && <Check size={16} className="export-check" />}
          </button>
          <button
            className={`export-mode-card ${mode === 'stems' ? 'is-selected' : ''}`}
            onClick={() => setMode('stems')}
          >
            <span className="export-mode-icon"><FileArchive size={19} /></span>
            <span className="export-mode-title">Стемы в ZIP</span>
            <span className="export-mode-hint">Отдельные файлы для каждой выбранной дорожки</span>
            {mode === 'stems' && <Check size={16} className="export-check" />}
          </button>
        </div>
      </div>

      <div className="export-section">
        <div className="export-label">Формат</div>
        <div className="format-grid">
          {availableFormats.map((f) => (
            <button
              key={f.id}
              className={`format-card ${format === f.id ? 'is-selected' : ''}`}
              onClick={() => setFormat(f.id)}
            >
              <span className="format-name">{f.title}</span>
              <span className="format-hint">{f.hint}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="export-section">
        <div className="export-label">
          {mode === 'mix' ? 'Дорожки и громкость' : 'Дорожки для экспорта'}
          <span>{chosen.length} из {available.length}</span>
        </div>
        <div className="export-stems">
          {available.map((s) => {
            const on = selected[s.id];
            return (
              <div key={s.id} className={`export-stem-row ${on ? 'is-on' : ''}`}>
                <button
                  className="export-stem-check"
                  onClick={() => toggle(s.id)}
                  aria-pressed={on}
                  aria-label={`${on ? 'Убрать' : 'Добавить'} дорожку ${s.label}`}
                  style={{ borderColor: on ? s.color : undefined, background: on ? `${s.color}22` : undefined }}
                >
                  {on && <Check size={13} style={{ color: s.color }} />}
                </button>
                <span className="export-stem-dot" style={{ background: s.color }} />
                <span className="export-stem-name">{s.label}</span>
                {mode === 'mix' && (
                  <>
                    <Volume2 size={14} className="export-vol-icon" />
                    <input
                      type="range"
                      className="mini-range"
                      min={0}
                      max={1.5}
                      step={0.01}
                      value={volumes[s.id]}
                      disabled={!on}
                      onChange={(e) => setVolumes((prev) => ({ ...prev, [s.id]: Number(e.target.value) }))}
                      aria-label={`Громкость ${s.label} при экспорте`}
                    />
                    <span className="export-vol-value">{Math.round(volumes[s.id] * 100)}%</span>
                  </>
                )}
                {mode === 'stems' && <span className="export-stem-ext">.{format}</span>}
              </div>
            );
          })}
        </div>
      </div>

      <div className="modal-inline-actions">
        <button className="btn btn--ghost" onClick={onClose} disabled={busy}>
          Отмена
        </button>
        <button className="btn btn--primary" onClick={runExport} disabled={busy || chosen.length === 0}>
          {busy ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
          {busy ? 'Готовим файлы…' : mode === 'mix' ? 'Экспортировать микс' : 'Экспортировать стемы'}
        </button>
      </div>
    </Modal>
  );
}
