import { SoundTouchNode } from '@soundtouchjs/audio-worklet';
import { mediaUrl, workletUrl } from './api';
import type { StemId } from './types';
import { clamp, STEM_IDS } from './utils';

export interface MixerState {
  volumes: Record<StemId, number>;
  muted: Record<StemId, boolean>;
  solo: Record<StemId, boolean>;
}

export interface EngineMixerInit {
  volumes?: Partial<Record<StemId, number>>;
  muted?: Partial<Record<StemId, boolean>>;
  solo?: Partial<Record<StemId, boolean>>;
}

export interface EngineInit {
  songId: string;
  stems: StemId[];
  duration: number;
  bpm?: number;
  timeSignature?: number;
  tempo?: number;
  pitch?: number;
  master?: number;
  mixer?: EngineMixerInit;
}

export interface EngineState {
  ready: boolean;
  loading: boolean;
  playing: boolean;
  tempo: number;
  pitch: number;
  master: number;
  volumes: Record<StemId, number>;
  muted: Record<StemId, boolean>;
  solo: Record<StemId, boolean>;
  loopA: number | null;
  loopB: number | null;
  loopEnabled: boolean;
  effectsAvailable: boolean;
  error: string | null;
  duration: number;
  countIn: boolean;
  countingIn: boolean;
  countInLeft: number | null;
}

function storedCountIn(): boolean {
  try {
    return localStorage.getItem('f4c:countIn') === '1';
  } catch {
    return false;
  }
}

type StateListener = () => void;
type FrameListener = (time: number) => void;

function defaultMixer(): MixerState {
  return {
    volumes: { vocals: 1, drums: 1, bass: 1, other: 1 },
    muted: { vocals: false, drums: false, bass: false, other: false },
    solo: { vocals: false, drums: false, bass: false, other: false },
  };
}

interface StemNodes {
  el: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  gain: GainNode;
  st: SoundTouchNode | null;
}

/**
 * Audio playback engine.
 *
 * Each stem is an HTMLAudioElement wired into an AudioContext so the browser
 * streams the WAV from the local engine (low memory use), while SoundTouch
 * AudioWorklet nodes provide independent tempo and pitch control. Playback
 * clock is the first stem's media element; all stems are kept in sync.
 */
export class PlayerEngine {
  readonly songId: string;
  readonly stems: StemId[];
  private duration: number;
  private ctx: AudioContext | null = null;
  private nodes: Partial<Record<StemId, StemNodes>> = {};
  private primary: StemId;
  private listeners = new Set<StateListener>();
  private frameListeners = new Set<FrameListener>();
  private state: EngineState;
  private raf = 0;
  private lastDriftCheck = 0;
  private disposed = false;
  private seekingLoop = false;
  private effectsAvailable = true;
  private playStartedAt = 0;
  private bpm: number;
  private timeSig: number;
  private countInToken = 0;
  private countInTimers: number[] = [];
  private countInOscs: OscillatorNode[] = [];

  constructor(init: EngineInit) {
    this.songId = init.songId;
    this.stems = init.stems.filter((s) => STEM_IDS.includes(s));
    this.primary = this.stems[0];
    this.duration = init.duration || 0;
    this.bpm = init.bpm && init.bpm >= 30 && init.bpm <= 300 ? init.bpm : 120;
    this.timeSig =
      init.timeSignature && init.timeSignature >= 2 && init.timeSignature <= 6
        ? Math.round(init.timeSignature)
        : 4;
    const mixer = defaultMixer();
    for (const stem of STEM_IDS) {
      const v = init.mixer?.volumes?.[stem];
      if (typeof v === 'number' && Number.isFinite(v)) mixer.volumes[stem] = clamp(v, 0, 1.5);
      const m = init.mixer?.muted?.[stem];
      if (typeof m === 'boolean') mixer.muted[stem] = m;
      const s = init.mixer?.solo?.[stem];
      if (typeof s === 'boolean') mixer.solo[stem] = s;
    }
    this.state = {
      ready: false,
      loading: true,
      playing: false,
      tempo: clamp(init.tempo ?? 1, 0.5, 1.5),
      pitch: clamp(init.pitch ?? 0, -6, 6),
      master: clamp(init.master ?? 0.85, 0, 1),
      volumes: mixer.volumes,
      muted: mixer.muted,
      solo: mixer.solo,
      loopA: null,
      loopB: null,
      loopEnabled: false,
      effectsAvailable: true,
      error: null,
      duration: this.duration,
      countIn: storedCountIn(),
      countingIn: false,
      countInLeft: null,
    };
  }

  // ---------------------------------------------------------------- loading
  async load(): Promise<void> {
    if (this.stems.length === 0) {
      this.state.error = 'Нет доступных дорожек';
      this.state.loading = false;
      this.emit();
      throw new Error('Нет доступных дорожек');
    }
    const AudioCtor: typeof AudioContext =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtor({ latencyHint: 'interactive' });
    this.ctx = ctx;
    let noFx = false;
    try {
      noFx = localStorage.getItem('f4c:disableFx') === '1';
    } catch {
      noFx = false;
    }
    if (noFx) {
      this.effectsAvailable = false;
    } else {
      try {
        await SoundTouchNode.register(ctx, workletUrl());
        this.effectsAvailable = true;
      } catch (err) {
        console.warn('[player] SoundTouch worklet unavailable, pitch control disabled', err);
        this.effectsAvailable = false;
      }
    }
    if (this.disposed) {
      void ctx.close().catch(() => undefined);
      return;
    }
    this.state.effectsAvailable = this.effectsAvailable;

    const loadPromises: Promise<void>[] = [];
    for (const stem of this.stems) {
      const el = new Audio();
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      // With SoundTouch, the browser must NOT preserve pitch (it would double-
      // compensate). Without the worklet, native pitch preservation lets the
      // tempo control work on its own.
      const preserve = !this.effectsAvailable;
      el.preservesPitch = preserve;
      (el as HTMLAudioElement & { mozPreservesPitch?: boolean }).mozPreservesPitch = preserve;
      (el as HTMLAudioElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch = preserve;
      el.playbackRate = this.state.tempo;
      el.src = mediaUrl(this.songId, stem);

      const source = ctx.createMediaElementSource(el);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      let st: SoundTouchNode | null = null;
      if (this.effectsAvailable) {
        st = new SoundTouchNode({ context: ctx });
        st.playbackRate.value = this.state.tempo;
        st.pitchSemitones.value = this.state.pitch;
        source.connect(st);
        st.connect(gain);
      } else {
        source.connect(gain);
      }
      gain.connect(ctx.destination);
      this.nodes[stem] = { el, source, gain, st };

      if (stem === this.primary) {
        el.addEventListener('ended', () => {
          if (this.disposed) return;
          const { loopEnabled, loopA } = this.state;
          if (loopEnabled && loopA != null) {
            if (!this.seekingLoop) {
              this.seekingLoop = true;
              void this.seek(loopA, true).finally(() => {
                this.seekingLoop = false;
              });
            }
            return;
          }
          this.state.playing = false;
          this.stopFrameLoop();
          this.emitFrame();
          this.emit();
        });
      }
      el.addEventListener('error', () => {
        if (this.disposed) return;
        this.state.error = 'Не удалось загрузить аудиодорожку';
        this.emit();
      });

      loadPromises.push(this.waitForElement(el));
    }

    try {
      await Promise.all(loadPromises);
    } catch (err) {
      if (!this.disposed) {
        this.state.error = 'Не удалось загрузить аудиодорожки трека';
        this.state.loading = false;
        this.emit();
      }
      throw err;
    }
    if (this.disposed) return;
    this.state.loading = false;
    this.state.ready = true;
    this.applyGains(true);
    this.emit();
    this.emitFrame();
  }

  private waitForElement(el: HTMLAudioElement): Promise<void> {
    return new Promise((resolve, reject) => {
      if (el.readyState >= 3) {
        resolve();
        return;
      }
      let done = false;
      const cleanup = () => {
        el.removeEventListener('canplay', onReady);
        el.removeEventListener('loadeddata', onReady);
        el.removeEventListener('error', onError);
        window.clearTimeout(timer);
      };
      const onReady = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve();
      };
      const onError = () => {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error('audio load error'));
      };
      // canplay is enough to start; loadeddata is a fallback for slow disks.
      const timer = window.setTimeout(() => {
        if (done) return;
        if (el.readyState >= 2) onReady();
        else {
          done = true;
          cleanup();
          reject(new Error('audio load timeout'));
        }
      }, 20000);
      el.addEventListener('canplay', onReady, { once: true });
      el.addEventListener('loadeddata', onReady, { once: true });
      el.addEventListener('error', onError, { once: true });
      if (el.readyState >= 3) onReady();
    });
  }

  // ---------------------------------------------------------------- state
  subscribe = (listener: StateListener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  subscribeFrame = (listener: FrameListener): (() => void) => {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  };

  getState(): EngineState {
    return {
      ...this.state,
      volumes: { ...this.state.volumes },
      muted: { ...this.state.muted },
      solo: { ...this.state.solo },
    };
  }

  private emit(): void {
    const snap = this.getState();
    this.listeners.forEach((l) => {
      try {
        l();
      } catch (err) {
        console.error(err);
      }
    });
    void snap;
  }

  private emitFrame(): void {
    const t = this.getTime();
    this.frameListeners.forEach((l) => {
      try {
        l(t);
      } catch (err) {
        console.error(err);
      }
    });
  }

  private primaryNode(): StemNodes | undefined {
    return this.nodes[this.primary];
  }

  getTime(): number {
    if (this.state.countingIn) return 0;
    const p = this.primaryNode();
    if (!p) return 0;
    const t = p.el.currentTime;
    if (Number.isFinite(this.duration) && this.duration > 0) return clamp(t, 0, this.duration);
    return Math.max(0, t);
  }

  getDuration(): number {
    const p = this.primaryNode();
    if (p && Number.isFinite(p.el.duration) && p.el.duration > 0) return p.el.duration;
    return this.duration;
  }

  // ---------------------------------------------------------------- transport
  async play(): Promise<void> {
    if (this.disposed || !this.state.ready || !this.ctx) return;
    if (this.state.playing) return;
    if (this.state.error) return;
    await this.ctx.resume().catch(() => undefined);
    const dur = this.getDuration();
    let t = this.getTime();
    if (dur > 0 && t >= dur - 0.06) {
      t = 0;
      this.setTimeAll(t);
    }
    if (this.state.loopEnabled && this.state.loopA != null && this.state.loopB != null) {
      if (t >= this.state.loopB - 0.03 || t < this.state.loopA - 0.03) {
        t = this.state.loopA;
        this.setTimeAll(t);
      }
    }
    const loopRestart = this.state.loopEnabled && this.state.loopA != null;
    const useCountIn = this.state.countIn && !loopRestart && t <= 0.15 && dur > 0;
    this.resetEffects();
    this.setTimeAll(t);
    if (useCountIn) {
      // Start the elements silently right away (keeps the browser autoplay
      // permission valid), keep gains at zero and schedule click/countdown UI.
      this.state.countingIn = true;
      this.state.countInLeft = this.timeSig;
      this.applyGains(true);
    }
    const elements = this.orderedNodes().map((n) => n.el);
    // Start all elements together. Calls are queued in the same task.
    const results = elements.map((el) => {
      try {
        return el.play();
      } catch (err) {
        return Promise.reject(err);
      }
    });
    try {
      const settled = await Promise.allSettled(results);
      const rejected = settled.find((r) => r.status === 'rejected');
      if (rejected && rejected.status === 'rejected') throw rejected.reason;
    } catch (err) {
      console.error('[player] play failed', err);
      this.cancelCountInSchedule();
      this.state.countingIn = false;
      this.state.countInLeft = null;
      this.state.playing = false;
      this.state.error = 'Не удалось запустить воспроизведение';
      this.applyGains(true);
      this.emit();
      return;
    }
    if (this.disposed) return;
    this.state.playing = true;
    this.state.error = null;
    this.playStartedAt = performance.now();
    if (useCountIn) this.startCountIn(t);
    else this.startFrameLoop();
    this.emit();
  }

  setCountIn(enabled: boolean): void {
    this.state.countIn = !!enabled;
    try {
      localStorage.setItem('f4c:countIn', enabled ? '1' : '0');
    } catch {
      /* ignore */
    }
    this.emit();
  }

  private startCountIn(resumeAt: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.cancelCountInSchedule();
    const token = ++this.countInToken;
    const beats = Math.max(2, Math.min(6, this.timeSig));
    const beatDur = 60 / (Math.max(20, this.bpm) * Math.max(0.25, this.state.tempo));
    const startAt = ctx.currentTime + 0.09;
    for (let i = 0; i < beats; i++) {
      const accent = i === 0;
      this.scheduleClick(startAt + i * beatDur, accent ? 1040 : 720, accent ? 0.42 : 0.3);
      const timer = window.setTimeout(() => {
        if (token !== this.countInToken || this.disposed) return;
        this.state.countInLeft = beats - i;
        this.emit();
      }, Math.max(0, i * beatDur * 1000 - 20));
      this.countInTimers.push(timer);
    }
    const done = window.setTimeout(() => {
      if (token !== this.countInToken || this.disposed || !this.state.countingIn) return;
      this.state.countingIn = false;
      this.state.countInLeft = null;
      this.countInTimers = [];
      this.countInOscs = [];
      // The elements were running silently from 0 during the count-in; rewind
      // and clear the SoundTouch buffers before unmuting so the song starts at 0.
      this.resetEffects();
      this.setTimeAll(resumeAt);
      this.applyGains(true);
      this.state.playing = true;
      this.playStartedAt = performance.now();
      this.startFrameLoop();
      this.emit();
      this.emitFrame();
    }, Math.ceil(beats * beatDur * 1000 + 40));
    this.countInTimers.push(done);
  }

  private scheduleClick(at: number, freq: number, volume: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, at);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(volume, at + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.12);
      osc.onended = () => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          /* ignore */
        }
      };
      this.countInOscs.push(osc);
    } catch {
      /* ignore */
    }
  }

  private cancelCountInSchedule(): void {
    this.countInToken += 1;
    this.countInTimers.forEach((t) => window.clearTimeout(t));
    this.countInTimers = [];
    this.countInOscs.forEach((o) => {
      try {
        o.stop();
        o.disconnect();
      } catch {
        /* ignore */
      }
    });
    this.countInOscs = [];
  }

  private cancelCountIn(restoreGains = true): void {
    const was = this.state.countingIn;
    this.cancelCountInSchedule();
    this.state.countingIn = false;
    this.state.countInLeft = null;
    if (was && restoreGains) this.applyGains(true);
  }

  pause(): void {
    if (!this.state.playing && !this.state.countingIn) return;
    const counting = this.state.countingIn;
    if (counting) this.cancelCountIn(false);
    this.stopElements();
    if (counting) {
      this.setTimeAll(0);
      this.applyGains(true);
    }
    this.state.playing = false;
    this.stopFrameLoop();
    this.emitFrame();
    this.emit();
  }

  async togglePlay(): Promise<void> {
    if (this.state.playing) this.pause();
    else await this.play();
  }

  private stopElements(): void {
    this.orderedNodes().forEach((n) => {
      try {
        n.el.pause();
      } catch {
        /* ignore */
      }
    });
  }

  private setTimeAll(t: number): void {
    const dur = this.getDuration();
    const safe = clamp(t, 0, dur > 0 ? Math.max(0, dur - 0.01) : Math.max(0, t));
    this.orderedNodes().forEach((n) => {
      try {
        n.el.currentTime = safe;
      } catch {
        /* metadata may not be ready for a non-primary stream */
      }
    });
  }

  /** Seek. If keepPlaying is true, playback continues from the new position. */
  async seek(target: number, keepPlaying?: boolean): Promise<void> {
    if (this.disposed) return;
    const dur = this.getDuration();
    const t = clamp(target, 0, Math.max(0, dur > 0 ? dur - 0.02 : target));
    const counting = this.state.countingIn;
    const wasPlaying = keepPlaying ?? (this.state.playing || counting);
    if (counting) this.cancelCountIn(false);
    if (this.state.playing) {
      this.stopElements();
      this.stopFrameLoop();
      this.state.playing = false;
    }
    if (counting) this.applyGains(true);
    this.setTimeAll(t);
    this.emitFrame();
    if (wasPlaying && this.state.ready) {
      // Slight delay lets all media elements settle on the new time.
      await new Promise((r) => window.setTimeout(r, 35));
      await this.play();
    } else {
      this.emit();
    }
  }

  skip(delta: number): void {
    const t = this.getTime() + delta;
    const wasPlaying = this.state.playing;
    void this.seek(t, wasPlaying);
  }

  // ---------------------------------------------------------------- effects
  private createEffectNode(): SoundTouchNode | null {
    if (!this.ctx || !this.effectsAvailable) return null;
    try {
      const st = new SoundTouchNode({ context: this.ctx });
      st.playbackRate.value = this.state.tempo;
      st.pitchSemitones.value = this.state.pitch;
      return st;
    } catch (err) {
      console.warn('[player] could not create SoundTouchNode', err);
      return null;
    }
  }

  /** Rebuild worklet nodes so no stale buffered audio survives seek/pause. */
  private resetEffects(): void {
    if (!this.ctx) return;
    for (const stem of this.stems) {
      const node = this.nodes[stem];
      if (!node) continue;
      if (node.st) {
        try {
          node.source.disconnect(node.st);
          node.st.disconnect();
          node.st.port.onmessage = null;
        } catch {
          /* ignore */
        }
      }
      const st = this.createEffectNode();
      if (st) {
        node.source.connect(st);
        st.connect(node.gain);
      } else if (!node.st) {
        // keep existing direct connection
      } else {
        try {
          node.source.connect(node.gain);
        } catch {
          /* ignore */
        }
      }
      node.st = st;
    }
  }

  setTempo(value: number): void {
    const tempo = Math.round(clamp(value, 0.5, 1.5) * 100) / 100;
    if (tempo === this.state.tempo) return;
    this.state.tempo = tempo;
    this.orderedNodes().forEach((n) => {
      try {
        n.el.playbackRate = tempo;
      } catch {
        /* ignore */
      }
      if (n.st) {
        n.st.playbackRate.value = tempo;
      }
    });
    this.emit();
  }

  setPitch(semitones: number): void {
    const pitch = Math.round(clamp(semitones, -6, 6));
    if (pitch === this.state.pitch) return;
    this.state.pitch = pitch;
    this.orderedNodes().forEach((n) => {
      if (n.st) n.st.pitchSemitones.value = pitch;
    });
    this.emit();
  }

  resetEffectsSettings(): void {
    const changedTempo = this.state.tempo !== 1;
    const changedPitch = this.state.pitch !== 0;
    this.state.tempo = 1;
    this.state.pitch = 0;
    this.orderedNodes().forEach((n) => {
      try {
        n.el.playbackRate = 1;
      } catch {
        /* ignore */
      }
      if (n.st) {
        n.st.playbackRate.value = 1;
        n.st.pitchSemitones.value = 0;
      }
    });
    if (changedTempo || changedPitch) this.emit();
  }

  // ---------------------------------------------------------------- mixer
  private orderedNodes(): StemNodes[] {
    return this.stems.map((s) => this.nodes[s]).filter((n): n is StemNodes => Boolean(n));
  }

  private anySolo(): boolean {
    return this.stems.some((s) => this.state.solo[s]);
  }

  private applyGains(immediate = false): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const solo = this.anySolo();
    for (const stem of this.stems) {
      const node = this.nodes[stem];
      if (!node) continue;
      const active = !this.state.muted[stem] && (!solo || this.state.solo[stem]);
      const target = this.state.countingIn ? 0 : active ? this.state.master * this.state.volumes[stem] : 0;
      try {
        node.gain.gain.cancelScheduledValues(now);
        if (immediate) node.gain.gain.setValueAtTime(target, now);
        else node.gain.gain.setTargetAtTime(target, now, 0.015);
      } catch {
        node.gain.gain.value = target;
      }
    }
  }

  toggleMute(stem: StemId): void {
    this.state.muted[stem] = !this.state.muted[stem];
    this.applyGains();
    this.emit();
  }

  toggleSolo(stem: StemId): void {
    this.state.solo[stem] = !this.state.solo[stem];
    this.applyGains();
    this.emit();
  }

  setVolume(stem: StemId, value: number): void {
    this.state.volumes[stem] = clamp(value, 0, 1.5);
    this.applyGains();
    this.emit();
  }

  setMaster(value: number): void {
    this.state.master = clamp(value, 0, 1);
    this.applyGains();
    this.emit();
  }

  // ---------------------------------------------------------------- loop
  setLoopA(): boolean {
    const t = this.getTime();
    this.state.loopA = Math.round(t * 100) / 100;
    if (this.state.loopB != null && this.state.loopB <= this.state.loopA + 0.4) {
      this.state.loopB = null;
      this.state.loopEnabled = false;
    }
    if (this.state.loopA != null && this.state.loopB != null) this.state.loopEnabled = true;
    this.emit();
    return true;
  }

  setLoopB(): boolean {
    const t = this.getTime();
    if (this.state.loopA != null && t <= this.state.loopA + 0.4) return false;
    this.state.loopB = Math.round(t * 100) / 100;
    if (this.state.loopA != null) this.state.loopEnabled = true;
    this.emit();
    return true;
  }

  toggleLoop(): void {
    if (this.state.loopA == null || this.state.loopB == null) return;
    this.state.loopEnabled = !this.state.loopEnabled;
    this.emit();
  }

  clearLoop(): void {
    this.state.loopA = null;
    this.state.loopB = null;
    this.state.loopEnabled = false;
    this.emit();
  }

  // ---------------------------------------------------------------- frame loop
  private startFrameLoop(): void {
    this.stopFrameLoop();
    this.lastDriftCheck = 0;
    const tick = () => {
      if (!this.state.playing || this.disposed) return;
      // Chromium pauses media elements itself if the system has no usable audio
      // output endpoint. Detect that instead of showing a frozen playhead.
      const clockNode = this.primaryNode();
      if (
        clockNode &&
        clockNode.el.paused &&
        performance.now() - this.playStartedAt > 1100 &&
        !this.seekingLoop
      ) {
        this.stopElements();
        this.state.playing = false;
        this.stopFrameLoop();
        this.state.error =
          'Звук не воспроизводится: не удалось открыть устройство вывода. Проверьте динамики или наушники и нажмите «Повторить загрузку».';
        this.emit();
        return;
      }
      const t = this.getTime();
      // Loop A-B handling.
      const { loopEnabled, loopA, loopB } = this.state;
      if (loopEnabled && loopA != null && loopB != null && t >= loopB - 0.035) {
        if (!this.seekingLoop) {
          this.seekingLoop = true;
          void this.seek(loopA, true).finally(() => {
            this.seekingLoop = false;
          });
        }
        return;
      }
      // Correct drift between elements (rare, but keeps stems phase-locked).
      const now = performance.now();
      if (now - this.lastDriftCheck > 700) {
        this.lastDriftCheck = now;
        const primary = this.primaryNode();
        if (primary && primary.el.currentTime > 0.1) {
          for (const stem of this.stems) {
            if (stem === this.primary) continue;
            const n = this.nodes[stem];
            if (!n) continue;
            const drift = n.el.currentTime - primary.el.currentTime;
            if (Math.abs(drift) > 0.06 && !n.el.paused) {
              try {
                n.el.currentTime = primary.el.currentTime;
              } catch {
                /* ignore */
              }
            }
          }
        }
      }
      this.emitFrame();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stopFrameLoop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  // ---------------------------------------------------------------- cleanup
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelCountInSchedule();
    this.stopFrameLoop();
    this.listeners.clear();
    this.frameListeners.clear();
    this.orderedNodes().forEach((n) => {
      try {
        n.el.pause();
        n.el.removeAttribute('src');
        n.el.load();
      } catch {
        /* ignore */
      }
      try {
        n.st?.disconnect();
        n.source.disconnect();
        n.gain.disconnect();
      } catch {
        /* ignore */
      }
    });
    this.nodes = {};
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx) {
      void ctx.close().catch(() => undefined);
    }
  }
}
