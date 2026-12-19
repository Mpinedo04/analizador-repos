import { tr } from '../i18n';
import type { HealthScoreResult, RepoActivityMetrics, RepoMetadata } from '../types/github';
import { getScoreTone } from './healthScore';

export type EcgRhythmState = 'steady' | 'elevated' | 'weak' | 'archived';

export interface RepoEcgProfile {
  state: EcgRhythmState;
  tone: 'emerald' | 'amber' | 'rose' | 'zinc';
  color: string;
  label: string;
  summary: string;
  /** Simulated heart rate mapped honestly from real 30-day activity & health */
  bpm: number;
  /** Waveform phase advance per 60fps tick */
  speed: number;
  /** Peak QRS amplitude (0.14..1.0) */
  amplitude: number;
  /** Phase units between beats */
  period: number;
  /** Subtle rhythm jitter when queue is congested */
  irregularity: number;
}

/**
 * Derives a deterministic RepoPulse ECG telemetry profile strictly from real repository
 * health and 30-day flow metrics (zero invented data).
 */
export function buildRepoEcgProfile(params: {
  health: HealthScoreResult;
  metrics: RepoActivityMetrics;
  metadata?: RepoMetadata | null;
}): RepoEcgProfile {
  const { health, metrics, metadata } = params;
  const score = health.globalScore;
  const absorption = Math.round(health.derived.absorptionRate30d);
  const closed30d = metrics.closed30d;
  const created30d = metrics.created30d;
  const totalFlow = closed30d + created30d;

  if (metadata?.archived) {
    return {
      state: 'archived',
      tone: 'zinc',
      color: '#a1a1aa',
      label: tr('Sin latido · Archivado'),
      summary: tr('Repositorio en solo lectura · flujo detenido'),
      bpm: 0,
      speed: 1.1,
      amplitude: 0.08,
      period: 210,
      irregularity: 0,
    };
  }

  const tone = getScoreTone(score);
  if (tone === 'rose' || (closed30d === 0 && created30d === 0 && score < 70)) {
    const flat = closed30d === 0;
    return {
      state: 'weak',
      tone: 'rose',
      color: '#fb7185',
      label: flat ? tr('Línea plana · Sin cierres (30d)') : tr('Pulso crítico · Cola sobrecargada'),
      summary: tr('{0}% absorción · {1} cerrados / {2} nuevos (30d)', absorption, closed30d, created30d),
      bpm: flat ? 28 : 42,
      speed: flat ? 1.35 : 1.75,
      amplitude: flat ? 0.16 : 0.36,
      period: flat ? 185 : 148,
      irregularity: flat ? 0.02 : 0.14,
    };
  }

  if (tone === 'amber') {
    const bpm = Math.min(126, Math.max(88, Math.round(88 + Math.min(38, totalFlow * 0.15))));
    return {
      state: 'elevated',
      tone: 'amber',
      color: '#fbbf24',
      label: tr('Pulso acelerado · En tensión'),
      summary: tr('{0}% absorción · {1} cerrados / {2} nuevos (30d)', absorption, closed30d, created30d),
      bpm,
      speed: 2.75,
      amplitude: 0.74,
      period: 84,
      irregularity: 0.1,
    };
  }

  // Healthy steady pulse: clean rhythmic peaks scaled slightly by actual 30d throughput
  const bpm = Math.min(82, Math.max(60, Math.round(62 + Math.min(20, Math.log10(totalFlow + 1) * 7))));
  const amp = totalFlow === 0 ? 0.55 : Math.min(1.0, 0.78 + Math.min(0.22, Math.log10(closed30d + 1) * 0.09));
  return {
    state: 'steady',
    tone: 'emerald',
    color: '#34d399',
    label: totalFlow === 0 ? tr('Pulso en reposo · Cola limpia') : tr('Pulso estable · Absorción sana'),
    summary:
      totalFlow === 0
        ? tr('Sin backlog pendiente en los últimos 30 días')
        : tr('{0}% absorción · {1} cerrados / {2} nuevos (30d)', absorption, closed30d, created30d),
    bpm,
    speed: 2.15,
    amplitude: amp,
    period: 118,
    irregularity: 0.02,
  };
}

/**
 * Evaluates a classic P-QRS-T cardiac waveform at `phase` for a given `RepoEcgProfile`.
 * Always returns a finite value in `[-0.55, 1.05]`.
 */
export function sampleEcgWaveform(phase: number, profile: RepoEcgProfile): number {
  const period = Math.max(40, profile.period);
  const m = ((phase % period) + period) % period;
  const amp = profile.amplitude;

  let base = 0;
  if (m < 8) {
    base = 0.14 * Math.sin((m / 8) * Math.PI) * amp; // P wave
  } else if (m < 14) {
    base = 0;
  } else if (m < 17) {
    base = -0.22 * Math.sin(((m - 14) / 3) * Math.PI) * amp; // Q dip
  } else if (m < 23) {
    base = 1.0 * Math.sin(((m - 17) / 6) * Math.PI) * amp; // R sharp spike
  } else if (m < 28) {
    base = -0.38 * Math.sin(((m - 23) / 5) * Math.PI) * amp; // S dip
  } else if (m < 44) {
    base = 0.25 * Math.sin(((m - 28) / 16) * Math.PI) * amp; // T wave
  }

  const noise =
    profile.irregularity > 0
      ? Math.sin(phase * 0.29) * Math.cos(phase * 0.11) * profile.irregularity * 0.45
      : 0;
  return base + noise;
}
