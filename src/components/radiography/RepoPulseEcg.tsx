import { tr, locale } from '../../i18n';
import { Activity } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import type { HealthScoreResult, RepoActivityMetrics, RepoMetadata } from '../../types/github';
import { buildRepoEcgProfile, sampleEcgWaveform } from '../../utils/repoPulseEcg';
import { usePanelVisible } from '../ModePanel';

interface RepoPulseEcgProps {
  health: HealthScoreResult;
  metrics: RepoActivityMetrics;
  metadata?: RepoMetadata | null;
}

export function RepoPulseEcg({ health, metrics, metadata }: RepoPulseEcgProps) {
  const visible = usePanelVisible();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const profile = useMemo(
    () => buildRepoEcgProfile({ health, metrics, metadata }),
    [locale, health, metrics, metadata]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !visible) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const sampleCount = 220;
    const samples = new Float32Array(sampleCount);
    let phase = 0;

    // Pre-seed waveform across full width so the strip opens already drawn (zero empty wait)
    for (let i = 0; i < sampleCount; i += 1) {
      phase += profile.speed;
      samples[i] = sampleEcgWaveform(phase, profile);
    }

    const renderFrame = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = Math.max(120, Math.round(rect.width || 480));
      const cssH = Math.max(40, Math.round(rect.height || 52));
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      // Subtle oscilloscope grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      for (let gx = 28; gx < cssW; gx += 28) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, cssH);
        ctx.stroke();
      }
      const midY = cssH * 0.58;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(cssW, midY);
      ctx.stroke();

      // Smooth fading trail on the left, crisp bright wave on the right
      const grad = ctx.createLinearGradient(0, 0, cssW, 0);
      grad.addColorStop(0, `${profile.color}22`);
      grad.addColorStop(0.28, `${profile.color}99`);
      grad.addColorStop(1, profile.color);

      ctx.beginPath();
      const padX = 8;
      const spanW = cssW - padX * 2;
      const ampPx = cssH * 0.42;
      for (let i = 0; i < sampleCount; i += 1) {
        const x = padX + (i / (sampleCount - 1)) * spanW;
        const y = midY - samples[i] * ampPx;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.9;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.shadowColor = profile.color;
      ctx.shadowBlur = 7;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Bright leading oscilloscope dot
      const headX = padX + spanW;
      const headY = midY - samples[sampleCount - 1] * ampPx;
      ctx.beginPath();
      ctx.arc(headX, headY, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      ctx.restore();
    };

    renderFrame();
    if (reducedMotion) return;

    let rafId = 0;
    let lastTs = 0;
    const tick = (ts: number) => {
      if (lastTs === 0) lastTs = ts;
      const dt = Math.min(2, Math.max(0.5, (ts - lastTs) / 16.6667));
      lastTs = ts;

      // Shift left by 1 sample and append next ECG sample
      samples.copyWithin(0, 1);
      phase += profile.speed * dt;
      samples[sampleCount - 1] = sampleEcgWaveform(phase, profile);

      renderFrame();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => cancelAnimationFrame(rafId);
  }, [profile, visible]);

  const badgeTone =
    profile.tone === 'emerald'
      ? 'text-emerald-300'
      : profile.tone === 'amber'
        ? 'text-amber-300'
        : profile.tone === 'rose'
          ? 'text-rose-300'
          : 'text-zinc-400';

  return (
    <div
      className="mt-4 rounded-xl border border-zinc-800/80 bg-[#0b0b12]/85 px-3 py-2.5"
      title={tr('Monitor de pulso real derivado de salud ({0}/100) y flujo de 30 días: {1}', health.globalScore, profile.summary)}
    >
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="inline-flex items-center gap-2">
          <span className="relative flex h-2 w-2 items-center justify-center">
            {profile.state !== 'archived' && (
              <span
                className="rp-radar-ping absolute inline-flex h-full w-full rounded-full"
                style={{ backgroundColor: profile.color }}
              />
            )}
            <span
              className="relative inline-flex h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: profile.color }}
            />
          </span>
          <Activity className="h-3.5 w-3.5 text-zinc-400" />
          <span className={`font-medium ${badgeTone}`}>{profile.label}</span>
        </div>
        <div className="flex items-center gap-2.5 font-mono text-[11px] tabular-nums text-zinc-400">
          <span>{profile.summary}</span>
          {profile.bpm > 0 && (
            <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300">
              {profile.bpm} {tr('ppm')}
            </span>
          )}
        </div>
      </div>
      <canvas
        ref={canvasRef}
        aria-label={tr('Electrocardiograma de actividad del repositorio: {0}', profile.label)}
        className="block h-[50px] w-full rounded-lg border border-zinc-800/60 bg-[#07070c]"
      />
    </div>
  );
}
