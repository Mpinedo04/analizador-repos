import { ArrowRight, ChevronDown, ChevronUp, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { HealthScoreResult, RepoActivityMetrics, RepoMetadata } from '../../types/github';
import { getScoreTone, simulateHealthScore } from '../../utils/healthScore';

interface WhatIfSimulatorProps {
  metadata: RepoMetadata | null;
  metrics: RepoActivityMetrics | null;
  health: HealthScoreResult | null;
}

export function WhatIfSimulator({ metadata, metrics, health }: WhatIfSimulatorProps) {
  const [expanded, setExpanded] = useState(false);
  const [simPrs, setSimPrs] = useState(0);
  const [simIssues, setSimIssues] = useState(0);
  const [simAbsorption, setSimAbsorption] = useState(0);

  useEffect(() => {
    if (metrics && health) {
      setSimPrs(metrics.openPrs);
      setSimIssues(metrics.openIssues);
      setSimAbsorption(Math.min(150, Math.round(health.derived.absorptionRate30d)));
    }
  }, [metrics, health]);

  const simulated = useMemo(() => {
    if (!metadata || !health) return null;
    return simulateHealthScore({
      stars: metadata.stars,
      openPrs: simPrs,
      openIssues: simIssues,
      absorptionRate30d: simAbsorption,
      stalePercentage: health.derived.stalePercentage,
    });
  }, [metadata, health, simPrs, simIssues, simAbsorption]);

  if (!metadata || !metrics || !health || !simulated) return null;

  const maxPrSlider = Math.max(50, Math.ceil(metrics.openPrs * 2));
  const maxIssueSlider = Math.max(100, Math.ceil(metrics.openIssues * 2));
  const delta = simulated.globalScore - health.globalScore;

  const simTone = getScoreTone(simulated.globalScore);
  const simColorClass =
    simTone === 'emerald'
      ? 'text-emerald-400'
      : simTone === 'amber'
        ? 'text-amber-400'
        : 'text-rose-400';

  const handleReset = () => {
    setSimPrs(metrics.openPrs);
    setSimIssues(metrics.openIssues);
    setSimAbsorption(Math.min(150, Math.round(health.derived.absorptionRate30d)));
  };

  return (
    <section className="rounded-2xl border border-zinc-800/80 bg-[#111114] transition-colors">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-zinc-900/40"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Simulador &ldquo;What-If&rdquo;
            </h2>
            <p className="text-xs text-zinc-500">
              Ajusta PRs, issues y tasa de absorción para proyectar la nota del repositorio
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <span className="hidden sm:inline">{expanded ? 'Ocultar' : 'Abrir simulador'}</span>
          {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-zinc-800/80 p-5">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Sliders */}
            <div className="space-y-5 lg:col-span-7">
              <div>
                <div className="mb-2 flex items-center justify-between text-xs">
                  <label htmlFor="whatif-prs" className="font-medium text-zinc-300">
                    PRs abiertos
                  </label>
                  <span className="font-mono tabular-nums text-zinc-200">
                    {simPrs}{' '}
                    <span className="text-zinc-500">(actual: {metrics.openPrs})</span>
                  </span>
                </div>
                <input
                  id="whatif-prs"
                  type="range"
                  min={0}
                  max={maxPrSlider}
                  value={simPrs}
                  onChange={(e) => setSimPrs(Number(e.target.value))}
                  className="rp-slider w-full"
                />
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between text-xs">
                  <label htmlFor="whatif-issues" className="font-medium text-zinc-300">
                    Issues abiertos
                  </label>
                  <span className="font-mono tabular-nums text-zinc-200">
                    {simIssues}{' '}
                    <span className="text-zinc-500">(actual: {metrics.openIssues})</span>
                  </span>
                </div>
                <input
                  id="whatif-issues"
                  type="range"
                  min={0}
                  max={maxIssueSlider}
                  value={simIssues}
                  onChange={(e) => setSimIssues(Number(e.target.value))}
                  className="rp-slider w-full"
                />
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between text-xs">
                  <label htmlFor="whatif-absorption" className="font-medium text-zinc-300">
                    Tasa de absorción mensual (30d)
                  </label>
                  <span className="font-mono tabular-nums text-zinc-200">
                    {simAbsorption}%{' '}
                    <span className="text-zinc-500">
                      (actual: {Math.round(health.derived.absorptionRate30d)}%)
                    </span>
                  </span>
                </div>
                <input
                  id="whatif-absorption"
                  type="range"
                  min={0}
                  max={150}
                  value={simAbsorption}
                  onChange={(e) => setSimAbsorption(Number(e.target.value))}
                  className="rp-slider w-full"
                />
              </div>

              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restablecer valores reales
              </button>
            </div>

            {/* Live Simulated Outcome */}
            <div className="flex flex-col justify-between rounded-xl border border-zinc-800/90 bg-zinc-950/70 p-4 lg:col-span-5">
              <div>
                <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                  Proyección simulada
                </span>

                <div className="mt-3 flex items-baseline gap-3 font-mono tabular-nums">
                  <span className="text-2xl font-semibold text-zinc-500">
                    {health.globalScore}
                  </span>
                  <ArrowRight className="h-4 w-4 text-zinc-600" />
                  <span className={`text-4xl font-bold ${simColorClass}`}>
                    {simulated.globalScore}
                  </span>
                  {delta !== 0 && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        delta > 0
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {delta > 0 ? `+${delta} pts` : `${delta} pts`}
                    </span>
                  )}
                </div>

                <div className="mt-3 rounded-lg border border-zinc-800/80 bg-zinc-900/60 p-3">
                  <div className="text-xs font-semibold text-zinc-200">
                    {simulated.diagnosis.label}
                  </div>
                  <p className="mt-1 text-xs text-zinc-400">
                    {simulated.diagnosis.description}
                  </p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-zinc-800/80 pt-3 font-mono text-[11px] tabular-nums">
                <div>
                  <div className="text-zinc-500">PRs/1k★</div>
                  <div className="text-zinc-200">{simulated.derived.prDensity1k.toFixed(1)}</div>
                </div>
                <div>
                  <div className="text-zinc-500">Ratio PR/I</div>
                  <div className="text-zinc-200">{simulated.derived.prIssueRatio.toFixed(2)}x</div>
                </div>
                <div>
                  <div className="text-zinc-500">Presión</div>
                  <div className="text-zinc-200">
                    {simulated.derived.weightedPressure1k.toFixed(1)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
