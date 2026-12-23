import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  Github,
  Info,
  Languages,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { Health, Settings, UpdaterStatus } from '../types';
import { LANGUAGES, WHISPER_MODEL_LABELS } from '../utils';
import { Modal, useToast } from './Overlay';

interface Props {
  health: Health | null;
  settings: Settings;
  updater: UpdaterStatus;
  onClose: () => void;
  onSave: (patch: Partial<Settings>) => Promise<void>;
  onCheckUpdates: () => void;
  onInstallUpdate: () => void;
}

type Tab = 'models' | 'updates' | 'about';

function updaterText(updater: UpdaterStatus): { title: string; text: string; tone: 'ok' | 'info' | 'warn' | 'error' } {
  switch (updater.state) {
    case 'checking':
      return { title: 'Проверяем обновления…', text: 'Соединяемся с GitHub Releases.', tone: 'info' };
    case 'available':
      return { title: `Доступна версия ${updater.version ? `v${updater.version}` : ''}`, text: 'Обновление уже скачивается в фоне.', tone: 'info' };
    case 'not-available':
      return { title: 'У вас последняя версия', text: 'Новых обновлений пока нет. Проверим снова автоматически позже.', tone: 'ok' };
    case 'downloading':
      return { title: `Загрузка обновления · ${Math.round(updater.percent || 0)}%`, text: 'После загрузки появится кнопка перезапуска.', tone: 'info' };
    case 'downloaded':
      return { title: `Обновление ${updater.version ? `v${updater.version}` : ''} готово`, text: 'Перезапустите приложение, чтобы установить новую версию.', tone: 'ok' };
    case 'development':
      return { title: 'Режим разработки', text: 'Автообновление работает в установленной версии приложения.', tone: 'info' };
    case 'error':
      return { title: 'Не удалось проверить обновления', text: updater.message || 'Проверьте подключение к интернету и попробуйте снова.', tone: 'error' };
    default:
      return { title: 'Автообновление включено', text: 'Проверка выполняется при запуске и каждые 4 часа.', tone: 'info' };
  }
}

export default function SettingsModal({
  health,
  settings,
  updater,
  onClose,
  onSave,
  onCheckUpdates,
  onInstallUpdate,
}: Props) {
  const { notify } = useToast();
  const [tab, setTab] = useState<Tab>('models');
  const [draft, setDraft] = useState<Settings>({ ...settings });
  const [busy, setBusy] = useState(false);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(settings), [draft, settings]);
  const version = health?.version || window.for4chies?.version || '1.0.0';
  const up = updaterText(updater);
  const canCheck = !!window.for4chies && window.for4chies.isPackaged !== undefined;
  const whisperInfo = health?.models.whisper;

  const save = async () => {
    if (busy || !dirty) {
      if (!dirty) onClose();
      return;
    }
    setBusy(true);
    try {
      await onSave(draft);
      onClose();
    } catch (err) {
      notify('error', 'Не удалось сохранить настройки', err instanceof Error ? err.message : '');
    } finally {
      setBusy(false);
    }
  };

  const checkUpdates = () => {
    if (!window.for4chies) {
      notify('info', 'Проверка обновлений доступна в установленном приложении');
      return;
    }
    onCheckUpdates();
  };

  const openDataFolder = () => {
    if (window.for4chies && health?.data_dir) {
      void window.for4chies.revealPath(health.data_dir);
    } else {
      notify('info', 'Папка данных', health?.data_dir || '');
    }
  };

  const openExternal = (url: string) => {
    if (window.for4chies) void window.for4chies.openExternal(url);
    else window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <Modal
      title="Настройки"
      subtitle="Модели, распознавание текста и обновления"
      icon={<Sparkles size={20} />}
      onClose={() => !busy && onClose()}
      width={700}
      footer={
        tab === 'models' ? (
          <div className="settings-footer">
            <span className="settings-footer-note">
              {dirty ? 'Есть несохранённые изменения' : 'Изменения применятся к новым задачам'}
            </span>
            <div className="settings-footer-actions">
              <button className="btn btn--ghost" onClick={onClose} disabled={busy}>
                Отмена
              </button>
              <button className="btn btn--primary" onClick={save} disabled={busy || !dirty}>
                {busy ? <Loader2 size={16} className="spin" /> : null}
                {busy ? 'Сохраняем…' : 'Сохранить'}
              </button>
            </div>
          </div>
        ) : undefined
      }
    >
      <div className="settings-tabs" role="tablist">
        <button className={`settings-tab ${tab === 'models' ? 'is-active' : ''}`} onClick={() => setTab('models')}>
          <Cpu size={16} /> Модели и текст
        </button>
        <button className={`settings-tab ${tab === 'updates' ? 'is-active' : ''}`} onClick={() => setTab('updates')}>
          <RefreshCw size={16} /> Обновления
        </button>
        <button className={`settings-tab ${tab === 'about' ? 'is-active' : ''}`} onClick={() => setTab('about')}>
          <Info size={16} /> О приложении
        </button>
      </div>

      {tab === 'models' && (
        <div className="settings-pane">
          <section className="settings-section">
            <div className="settings-section-head">
              <div className="settings-section-icon settings-section-icon--violet">
                <Languages size={17} />
              </div>
              <div>
                <h3>Модель распознавания текста</h3>
                <p>Whisper распознаёт вокал и синхронизирует строки с плеером. Модель скачивается один раз и дальше работает офлайн.</p>
              </div>
            </div>
            <div className="model-options">
              {(['base', 'small', 'medium'] as const).map((id) => {
                const info = WHISPER_MODEL_LABELS[id];
                const meta = whisperInfo?.models.find((m) => m.id === id);
                const isInstalled = meta?.installed;
                const active = draft.whisper_model === id;
                return (
                  <button
                    key={id}
                    className={`model-option ${active ? 'is-selected' : ''}`}
                    onClick={() => setDraft({ ...draft, whisper_model: id })}
                  >
                    <span className="radio-dot">{active && <span />}</span>
                    <span className="model-option-main">
                      <span className="model-option-title">
                        {info.name}
                        {isInstalled ? (
                          <span className="model-badge model-badge--ok">
                            <CheckCircle2 size={12} /> установлена
                          </span>
                        ) : (
                          <span className="model-badge">
                            <CloudDownload size={12} /> ~{meta?.size_mb || (id === 'base' ? 145 : id === 'medium' ? 1530 : 484)} МБ
                          </span>
                        )}
                        {id === 'small' && <span className="model-badge model-badge--accent">рекомендуем</span>}
                      </span>
                      <span className="model-option-hint">{info.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-grid-2">
              <label className="field">
                <span className="field-label">Язык песен</span>
                <select
                  value={draft.lyrics_language}
                  onChange={(e) => setDraft({ ...draft, lyrics_language: e.target.value })}
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
                <span className="field-hint">Автоопределение надёжно работает для большинства языков.</span>
              </label>
              <label className="field">
                <span className="field-label">Формат экспорта по умолчанию</span>
                <select
                  value={draft.export_format}
                  onChange={(e) => setDraft({ ...draft, export_format: e.target.value })}
                >
                  <option value="wav">WAV · без потерь</option>
                  <option value="mp3">MP3 · 320 kbps</option>
                  <option value="flac">FLAC · без потерь</option>
                </select>
                <span className="field-hint">Можно поменять в окне экспорта для каждого трека.</span>
              </label>
            </div>
          </section>

          <section className="settings-section">
            <button
              className={`toggle-row ${draft.auto_lyrics ? 'is-on' : ''}`}
              onClick={() => setDraft({ ...draft, auto_lyrics: !draft.auto_lyrics })}
              aria-pressed={draft.auto_lyrics}
            >
              <span className="toggle-switch">
                <span />
              </span>
              <span className="toggle-text">
                <span className="toggle-title">Распознавать текст сразу при разборе трека</span>
                <span className="toggle-hint">
                  Если выключить, текст можно будет распознать вручную в любой момент в студии.
                </span>
              </span>
            </button>
          </section>

          <div className="engine-info-card">
            <div className="engine-info-head">
              <ShieldCheck size={15} />
              <span>Встроенные офлайн-модели</span>
            </div>
            <div className="engine-model-chips">
              <span className={health?.models.demucs.installed ? 'ok' : 'warn'}>
                HTDemucs v4 {health?.models.demucs.installed ? '· готова' : '· скачается автоматически'}
              </span>
              <span className={health?.models.beat_this.installed ? 'ok' : 'warn'}>
                Beat This! {health?.models.beat_this.installed ? '· готова' : '· скачается автоматически'}
              </span>
              <span className="ok">lv-chordia · встроена</span>
            </div>
            <p>Демо-режимов и ограничений нет: все функции доступны бесплатно и без интернета (кроме первой загрузки модели текста).</p>
          </div>
        </div>
      )}

      {tab === 'updates' && (
        <div className="settings-pane">
          <div className="update-hero">
            <div className="update-hero-icon">
              <RefreshCw size={24} />
            </div>
            <div>
              <div className="update-hero-version">For4chies {version}</div>
              <div className="update-hero-channel">Стабильный канал · GitHub Releases</div>
            </div>
          </div>
          <div className={`update-status-card update-status-card--${up.tone}`}>
            <div className="update-status-title">
              {updater.state === 'checking' || updater.state === 'downloading' ? (
                <Loader2 size={16} className="spin" />
              ) : updater.state === 'downloaded' || updater.state === 'not-available' ? (
                <CheckCircle2 size={16} />
              ) : (
                <Info size={16} />
              )}
              {up.title}
            </div>
            <p>{up.text}</p>
            {updater.state === 'downloading' && (
              <div className="progress-track progress-track--thick">
                <div className="progress-fill" style={{ width: `${Math.max(3, updater.percent || 0)}%` }} />
              </div>
            )}
            <div className="update-actions">
              {updater.state === 'downloaded' ? (
                <button className="btn btn--primary" onClick={onInstallUpdate}>
                  <Download size={16} /> Перезапустить и обновить
                </button>
              ) : (
                <button
                  className="btn btn--ghost"
                  onClick={checkUpdates}
                  disabled={updater.state === 'checking' || updater.state === 'downloading'}
                >
                  <RefreshCw size={15} className={updater.state === 'checking' ? 'spin' : ''} />
                  Проверить обновления
                </button>
              )}
              {!canCheck && <span className="update-dev-note">Доступно в установленной версии</span>}
            </div>
          </div>
          <div className="settings-section settings-section--plain">
            <h3>Как работает автообновление</h3>
            <ul className="settings-list">
              <li>При запуске и каждые 4 часа приложение проверяет новые релизы на GitHub.</li>
              <li>Обновление скачивается в фоне, не мешая работе со стемом.</li>
              <li>После загрузки появится кнопка «Перезапустить и обновить» — треки и настройки сохранятся.</li>
              <li>Модели и исходные треки не входят в обновление, поэтому оно весит немного.</li>
            </ul>
          </div>
        </div>
      )}

      {tab === 'about' && (
        <div className="settings-pane">
          <div className="about-hero">
            <div className="about-logo">
              <Sparkles size={28} />
            </div>
            <div>
              <h3>For4chies {version}</h3>
              <p>Полноценная бесплатная студия разбора песен. Без подписок, рекламы, лимитов и загрузки ваших треков в облако.</p>
            </div>
          </div>

          <div className="about-grid">
            <div className="about-card">
              <h4>Разделение на стемы</h4>
              <p>HTDemucs v4 (Meta Research, MIT) — вокал, ударные, бас и остальные инструменты.</p>
            </div>
            <div className="about-card">
              <h4>Аккорды и тональность</h4>
              <p>lv-chordia (ISMIR 2019, MIT) — ансамбль из 5 нейросетей и HMM-декодер; тональность по профилям Крамхансля.</p>
            </div>
            <div className="about-card">
              <h4>Темп и доли</h4>
              <p>Beat This! (JKU Linz) — нейросетевой трекер битов и сильных долей.</p>
            </div>
            <div className="about-card">
              <h4>Текст песни</h4>
              <p>faster-whisper (MIT) на базе OpenAI Whisper — распознавание вокала с таймкодами строк.</p>
            </div>
          </div>

          <div className="about-data-row">
            <div>
              <div className="settings-label">Папка данных</div>
              <code className="data-path">{health?.data_dir || '—'}</code>
            </div>
            <button className="btn btn--ghost" onClick={openDataFolder}>
              <FolderOpen size={15} /> Открыть папку
            </button>
          </div>

          <div className="about-links">
            <button className="btn btn--ghost" onClick={() => openExternal('https://github.com/tim05062012/For4chies')}>
              <Github size={16} /> Исходный код на GitHub <ExternalLink size={13} />
            </button>
            <button
              className="btn btn--ghost"
              onClick={() => openExternal('https://github.com/tim05062012/For4chies/releases')}
            >
              <Download size={16} /> Все релизы
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
