import { tr, translateLabel } from '../../i18n';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  SlidersHorizontal,
  Wand2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  HealthScoreResult,
  RepoActivityMetrics,
  RepoMetadata,
  WhatIfPresetRequest,
} from '../../types/github';
import { getScoreTone, simulateHealthScore } from '../../utils/healthScore';
import { ScoreDial } from '../ScoreDial';

interface WhatIfSimulatorProps {
  metadata: RepoMetadata | null;
  metrics: RepoActivityMetrics | null;
  health: HealthScoreResult | null;
  expanded: boolean;
  onToggle: () => void;
  externalPreset?: WhatIfPresetRequest | null;
}

export function WhatIfSimulator({
  metadata,
  metrics,
  health,
  externalPreset,
  expanded,
  onToggle,
}: WhatIfSimulatorProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [simPrs, setSimPrs] = useState(0);
  const [simIssues, setSimIssues] = useState(0);
  const [simAbsorption, setSimAbsorption] = useState(0);
  const [simStalePct, setSimStalePct] = useState(0);
  const [isPristine, setIsPristine] = useState(true);
  const [activePresetLabel, setActivePresetLabel] = useState<string | null>(null);

  useEffect(() => {
    if (metrics && health) {
      setSimPrs(metrics.openPrs);
      setSimIssues(metrics.openIssues);
      setSimAbsorption(Math.round(health.derived.absorptionRate30d));
      setSimStalePct(Math.round(health.derived.stalePercentage));
      setIsPristine(true);
      setActivePresetLabel(null);
    }
  }, [metrics, health]);

  useEffect(() => {
    if (!externalPreset) return;
    setSimPrs(externalPreset.openPrs);
    setSimIssues(externalPreset.openIssues);
    setSimAbsorption(Math.round(externalPreset.absorptionRate30d));
    setSimStalePct(Math.round(externalPreset.stalePercentage));
    setIsPristine(false);
    setActivePresetLabel(externalPreset.reason);

    const timer = setTimeout(() => {
      const section = sectionRef.current;
      if (!section || section.closest('[inert]')) return;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      section.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth', block: 'center' });
    }, 60);
    return () => clearTimeout(timer);
  }, [externalPreset]);

  const simulated = useMemo(() => {
    if (!metadata || !health) return null;
    // Guarantee exact identity (zero rounding phantom delta) before the user moves any control
    if (isPristine) return health;
    return simulateHealthScore({
      stars: metadata.stars,
      openPrs: simPrs,
      openIssues: simIssues,
      absorptionRate30d: simAbsorption,
      stalePercentage: simStalePct,
    });
  }, [metadata, health, isPristine, simPrs, simIssues, simAbsorption, simStalePct]);

  if (!metadata || !metrics || !health || !simulated) return null;

  const maxPrSlider = Math.max(50, Math.ceil(metrics.openPrs * 2));
  const maxIssueSlider = Math.max(100, Math.ceil(metrics.openIssues * 2));
  const maxAbsorptionSlider = Math.max(150, Math.ceil(health.derived.absorptionRate30d), simAbsorption);
  const noOpenTickets = simPrs + simIssues === 0;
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
    setSimAbsorption(Math.round(health.derived.absorptionRate30d));
    setSimStalePct(Math.round(health.derived.stalePercentage));
    setIsPristine(true);
    setActivePresetLabel(null);
  };

  const baseAbsorption = Math.round(health.derived.absorptionRate30d);
  const baseStalePct = Math.round(health.derived.stalePercentage);

  const quickScenarios = [
    {
      label: tr('Reducir PRs al 50%'),
      apply: () => {
        setSimPrs(Math.floor(metrics.openPrs * 0.5));
        setSimIssues(metrics.openIssues);
        setSimAbsorption(baseAbsorption);
        setSimStalePct(baseStalePct);
        setIsPristine(false);
        setActivePresetLabel(tr('Escenario rápido: reducir PRs abiertos a la mitad'));
      },
    },
    {
      label: tr('Absorción al 100%'),
      apply: () => {
        setSimPrs(metrics.openPrs);
        setSimIssues(metrics.openIssues);
        setSimAbsorption(Math.max(100, baseAbsorption));
        setSimStalePct(baseStalePct);
        setIsPristine(false);
        setActivePresetLabel(tr('Escenario rápido: cerrar al menos el 100% de lo que entra al mes'));
      },
    },
    {
      label: tr('Limpiar cola +60d'),
      apply: () => {
        const nextStale = Math.min(10, baseStalePct);
        setSimPrs(metrics.openPrs);
        setSimIssues(metrics.openIssues);
        setSimAbsorption(baseAbsorption);
        setSimStalePct(nextStale);
        setIsPristine(nextStale === baseStalePct);
        setActivePresetLabel(
          nextStale === baseStalePct
            ? tr('Escenario rápido: la cola +60d ya está limpia ({0}%)', baseStalePct)
            : tr('Escenario rápido: reducir estancamiento +60d al {0}%', nextStale)
        );
      },
    },
  ];

  const pillarDiffs = [
    {
      label: tr('Absorción'),
      before: Math.round(health.pillars.scoreAbsorcion),
      after: Math.round(simulated.pillars.scoreAbsorcion),
    },
    {
      label: 'PRs',
      before: Math.round(health.pillars.scorePRs),
      after: Math.round(simulated.pillars.scorePRs),
    },
    {
      label: 'Issues',
      before: Math.round(health.pillars.scoreIssues),
      after: Math.round(simulated.pillars.scoreIssues),
    },
    {
      label: tr('Equilibrio'),
      before: Math.round(health.pillars.scoreEquilibrio),
      after: Math.round(simulated.pillars.scoreEquilibrio),
    },
    {
      label: tr('Frescura'),
      before: Math.round(health.pillars.scoreFrescura),
      after: Math.round(simulated.pillars.scoreFrescura),
    },
  ];

  return (
    <section
      ref={sectionRef}
      className="rp-panel !p-0 transition-colors"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-zinc-900/40"
      >
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div>
            <h2 className="rp-report-title">
              {tr('Simulador “What-If”')}
            </h2>
            <p className="text-xs text-zinc-500">
              {tr('Ajusta PRs, issues, absorción o deuda +60d para proyectar la nota del repositorio')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <span className="hidden sm:inline">{expanded ? tr('Ocultar') : tr('Abrir simulador')}</span>
          {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-zinc-800/80 p-5">
          {/* Quick 1-click scenarios */}
          <div className="mb-5 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400">
              <Wand2 className="h-3 w-3 text-indigo-400" />
              {tr('Escenarios rápidos:')}
            </span>
            {quickScenarios.map((sc) => (
              <button
                key={sc.label}
                type="button"
                onClick={sc.apply}
                className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-200"
              >
                {sc.label}
              </button>
            ))}
          </div>

          {activePresetLabel && (
            <div className="mb-4 rounded-xl border border-indigo-500/25 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
              {activePresetLabel}
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Sliders */}
            <div className="space-y-4 lg:col-span-7">
              <div>
                <div className="mb-2 flex items-center justify-between text-xs">
                  <label htmlFor="whatif-prs" className="font-medium text-zinc-300">
                    {tr('PRs abiertos')}
                  </label>
                  <span className="font-mono tabular-nums text-zinc-200">
                    {simPrs}{' '}
                    <span className="text-zinc-500">{tr('(actual:')} {metrics.openPrs})</span>
                  </span>
                </div>
                <input
                  id="whatif-prs"
                  type="range"
                  min={0}
                  max={maxPrSlider}
                  value={simPrs}
                  onChange={(e) => {
                    setSimPrs(Number(e.target.value));
                    setIsPristine(false);
                    setActivePresetLabel(null);
                  }}
                  className="rp-slider w-full"
                />
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between text-xs">
                  <label htmlFor="whatif-issues" className="font-medium text-zinc-300">
                    {tr('Issues abiertos')}
                  </label>
                  <span className="font-mono tabular-nums text-zinc-200">
                    {simIssues}{' '}
                    <span className="text-zinc-500">{tr('(actual:')} {metrics.openIssues})</span>
                  </span>
                </div>
                <input
                  id="whatif-issues"
                  type="range"
                  min={0}
                  max={maxIssueSlider}
                  value={simIssues}
                  onChange={(e) => {
                    setSimIssues(Number(e.target.value));
                    setIsPristine(false);
                    setActivePresetLabel(null);
                  }}
                  className="rp-slider w-full"
                />
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between text-xs">
                  <label htmlFor="whatif-absorption" className="font-medium text-zinc-300">
                    {tr('Tasa de absorción mensual (30d)')}
                  </label>
                  <span className="font-mono tabular-nums text-zinc-200">
                    {simAbsorption}%{' '}
                    <span className="text-zinc-500">
                      {tr('(actual:')} {Math.round(health.derived.absorptionRate30d)}%)
                    </span>
                  </span>
                </div>
                <input
                  id="whatif-absorption"
                  type="range"
                  min={0}
                  max={maxAbsorptionSlider}
                  value={simAbsorption}
                  onChange={(e) => {
                    setSimAbsorption(Number(e.target.value));
                    setIsPristine(false);
                    setActivePresetLabel(null);
                  }}
                  className="rp-slider w-full"
                />
              </div>

              <div className={noOpenTickets ? 'opacity-50' : ''}>
                <div className="mb-2 flex items-center justify-between text-xs">
                  <label htmlFor="whatif-stale" className="font-medium text-zinc-300">
                    {tr('Cola estancada (+60d)')}
                  </label>
                  <span className="font-mono tabular-nums text-zinc-200">
                    {noOpenTickets ? tr('0% (sin tickets abiertos)') : `${simStalePct}%`}{' '}
                    {!noOpenTickets && (
                      <span className="text-zinc-500">
                        {tr('(actual:')} {Math.round(health.derived.stalePercentage)}%)
                      </span>
                    )}
                  </span>
                </div>
                <input
                  id="whatif-stale"
                  type="range"
                  min={0}
                  max={100}
                  disabled={noOpenTickets}
                  value={noOpenTickets ? 0 : simStalePct}
                  onChange={(e) => {
                    setSimStalePct(Number(e.target.value));
                    setIsPristine(false);
                    setActivePresetLabel(null);
                  }}
                  className="rp-slider w-full disabled:cursor-not-allowed"
                />
              </div>

              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {tr('Restablecer valores reales')}
              </button>
            </div>

            {/* Live Simulated Outcome */}
            <div className="flex flex-col justify-between rounded-xl border border-zinc-800/90 bg-zinc-950/70 p-4 lg:col-span-5">
              <div>
                <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                  {tr('Proyección simulada')}
                </span>

                <div className="mt-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-baseline gap-2.5 font-mono tabular-nums">
                      <span className="text-xl font-semibold text-zinc-500">
                        {health.globalScore}
                      </span>
                      <ArrowRight className="h-4 w-4 text-zinc-600" />
                      <span className={`text-3xl font-bold transition-colors duration-300 ${simColorClass}`}>
                        {simulated.globalScore}
                      </span>
                    </div>
                    {delta !== 0 && (
                      <span
                        className={`mt-1.5 inline-block rounded-full px-2 py-0.5 font-mono text-xs font-semibold ${
                          delta > 0
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {delta > 0 ? `+${delta} pts` : `${delta} pts`}
                      </span>
                    )}
                  </div>
                  <div className="w-[82px] shrink-0 [&_.rp-dial]:w-[82px]">
                    <ScoreDial score={simulated.globalScore} />
                  </div>
                </div>

                <div className="mt-3 rounded-lg border border-zinc-800/80 bg-zinc-900/60 p-3">
                  <div className="text-xs font-semibold text-zinc-200">
                    {translateLabel(simulated.diagnosis.label)}
                  </div>
                  <p className="mt-1 text-xs text-zinc-400">
                    {translateLabel(simulated.diagnosis.description)}
                  </p>
                </div>

                {/* Before -> After per-pillar diff */}
                <div className="mt-3 space-y-2 rounded-lg border border-zinc-800/60 bg-zinc-900/30 p-2.5 text-[11px]">
                  {pillarDiffs.map((p) => {
                    const diff = p.after - p.before;
                    const barTone = getScoreTone(p.after);
                    const barClass =
                      barTone === 'emerald'
                        ? 'bg-emerald-500'
                        : barTone === 'amber'
                          ? 'bg-amber-500'
                          : 'bg-rose-500';
                    return (
                      <div key={p.label} className="space-y-1">
                        <div className="flex items-center justify-between font-mono tabular-nums">
                          <span className="font-sans text-zinc-400">{p.label}</span>
                          <span className="flex items-center gap-1.5">
                            <span className="text-zinc-500">{p.before}</span>
                            <span className="text-zinc-600">→</span>
                            <span
                              className={
                                diff > 0
                                  ? 'font-semibold text-emerald-400'
                                  : diff < 0
                                    ? 'font-semibold text-rose-400'
                                    : 'text-zinc-300'
                              }
                            >
                              {p.after}
                            </span>
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800/80">
                          <div
                            className={`h-full rounded-full transition-[width,background-color] duration-300 ease-out ${barClass}`}
                            style={{ width: `${Math.min(100, Math.max(2, p.after))}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 border-t border-zinc-800/80 pt-3 font-mono text-[11px] tabular-nums">
                <div>
                  <div className="text-zinc-500">PRs/1k★</div>
                  <div className="text-zinc-200">{simulated.derived.prDensity1k.toFixed(1)}</div>
                </div>
                <div>
                  <div className="text-zinc-500">Ratio PR/I</div>
                  <div className="text-zinc-200">{simulated.derived.prIssueRatio.toFixed(2)}x</div>
                </div>
                <div>
                  <div className="text-zinc-500">{tr('Presión')}</div>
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
