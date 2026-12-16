const STORAGE_KEY = 'repopulse_walk_sound_v1';

/**
 * Zero-asset procedural Web Audio API synthesizer for RepoPulse's 3D Walk Mode.
 * - Starts muted by default (respecting browser autoplay policies and user comfort).
 * - Persists user mute preference safely in `localStorage`.
 * - Lazily creates & resumes `AudioContext` on first audible cue; degrades to a no-op in Node/Vitest.
 */
export class WalkSoundEngine {
  private ctx: AudioContext | null = null;
  private muted: boolean;
  private lastStepAt = 0;
  private lastHoverAt = 0;

  constructor(initialMuted?: boolean) {
    if (typeof initialMuted === 'boolean') {
      this.muted = initialMuted;
    } else {
      this.muted = WalkSoundEngine.readStoredMuted();
    }
  }

  static readStoredMuted(): boolean {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
      if (raw === 'on') return false;
      if (raw === 'off') return true;
    } catch {
      // Ignore storage failures
    }
    return true;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, nextMuted ? 'off' : 'on');
      }
    } catch {
      // Ignore storage failures
    }
    if (!nextMuted) {
      this.ensureContext();
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /** Soft gallery floor footstep synced to walk/sprint stride phase */
  playFootstep(sprinting: boolean): void {
    const nowMs = performance.now();
    const minInterval = sprinting ? 230 : 350;
    if (nowMs - this.lastStepAt < minInterval) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.lastStepAt = nowMs;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    osc.type = 'triangle';
    const baseFreq = sprinting ? 112 + Math.random() * 18 : 88 + Math.random() * 14;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.065);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(sprinting ? 420 : 300, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(sprinting ? 0.055 : 0.036, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  /** Smooth resonant air whoosh when stepping through a glowing portal */
  playPortalWhoosh(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const bufferSize = Math.floor(ctx.sampleRate * 0.28);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((i / bufferSize) * Math.PI);
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(2.6, now);
    filter.frequency.setValueAtTime(260, now);
    filter.frequency.exponentialRampToValueAtTime(980, now + 0.14);
    filter.frequency.exponentialRampToValueAtTime(340, now + 0.28);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.07);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.29);
  }

  /** Ultra-subtle futuristic focus tick when aiming onto a new interactive exhibit */
  playHoverTick(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastHoverAt < 90) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.lastHoverAt = nowMs;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1240, now + 0.032);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.022, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  /** Soft crystalline 2-note UI chime when opening or closing an exhibit viewer */
  playModalCue(open: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = open ? [523.25, 659.25] : [587.33, 440.0];

    freqs.forEach((freq, idx) => {
      const start = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.032, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.15);
    });
  }

  /** Gentle vertical lift/descent cue for aerial overview or jump */
  playLiftCue(up: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(up ? 280 : 480, now);
    osc.frequency.exponentialRampToValueAtTime(up ? 520 : 240, now + 0.14);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.03, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
