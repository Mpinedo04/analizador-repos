import {
  Activity,
  ArrowUpRight,
  CalendarClock,
  Clock,
  Loader2,
  Search,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { QUICK_PRESETS } from '../../data/demoData';
import type { RepoAnalysis, WhatIfPresetRequest } from '../../types/github';
import { parseRepoInput } from '../../utils/format';
import { RateLimitBanner } from '../RateLimitBanner';
import { ActionableInsights } from './ActionableInsights';
import { FlowAndRiskPanel } from './FlowAndRiskPanel';
import { HealthHistoryChart } from './HealthHistoryChart';
import { KpiGrid } from './KpiGrid';
import { PillarsBreakdown } from './PillarsBreakdown';
import { VerdictHeader } from './VerdictHeader';
import { WhatIfSimulator } from './WhatIfSimulator';

interface RadiographyViewProps {
  analysis: RepoAnalysis | null;
  recentRepos: string[];
  comparedRepoNames: Set<string>;
  hasToken: boolean;
  onAnalyze: (owner: string, repo: string, forceRefresh?: boolean) => void;
  onLoadDemo: (fullName?: string) => void;
  onOpenTokenModal: () => void;
  onAddToComparator: (analysis: RepoAnalysis) => void;
}

export function RadiographyView({
  analysis,
  recentRepos,
  comparedRepoNames,
  hasToken,
  onAnalyze,
  onLoadDemo,
  onOpenTokenModal,
  onAddToComparator,
}: RadiographyViewProps) {
  const [query, setQuery] = useState(analysis?.fullName ?? '');
  const [inputError, setInputError] = useState<string | null>(null);
  const [whatIfPreset, setWhatIfPreset] = useState<WhatIfPresetRequest | null>(null);

  useEffect(() => {
    if (analysis?.fullName) {
      setQuery(analysis.fullName);
      setWhatIfPreset(null);
    }
  }, [analysis?.fullName]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseRepoInput(query);
    if (!parsed) {
      setInputError('Introduce un repositorio válido como owner/repo o una URL de GitHub.');
      return;
    }
    setInputError(null);
    onAnalyze(parsed.owner, parsed.repo);
  };

  const handleQuickSelect = (fullName: string) => {
    const parsed = parseRepoInput(fullName);
    if (!parsed) return;
    setQuery(fullName);
    setInputError(null);
    onAnalyze(parsed.owner, parsed.repo);
  };

  const isLoading =
    analysis?.loadingPhase === 'metadata' || analysis?.loadingPhase === 'metrics';

  const isInComparator = Boolean(
    analysis && comparedRepoNames.has(analysis.fullName.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Search Hero */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#111114] p-5 sm:p-6">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl">
              Radiografía de repositorio
            </h1>
            <p className="text-xs text-zinc-400 sm:text-sm">
              Separa el hype (estrellas) de la carga real de PRs, issues, ritmo de absorción y cuellos de botella.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onLoadDemo(analysis?.fullName)}
            className="mt-2 inline-flex w-fit items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-300 sm:mt-0"
          >
            <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
            Probar modo demo
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2.5 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (inputError) setInputError(null);
              }}
              placeholder="Pega una URL (https://github.com/owner/repo) o escribe owner/repo..."
              aria-label="Repositorio de GitHub"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-10 pr-4 font-mono text-sm text-zinc-100 placeholder-zinc-500 transition-colors focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500/40"
            />
          </div>
          <button
            type="submit"
            disabled={isLoading}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-500 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Analizando...
              </>
            ) : (
              'Analizar'
            )}
          </button>
        </form>

        {inputError && <p className="mt-2 text-xs text-rose-400">{inputError}</p>}

        {/* Recent analyzed repos */}
        {recentRepos.length > 0 && (
          <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500">
              <Clock className="h-3 w-3" />
              Recientes:
            </span>
            {recentRepos.map((repoName) => {
              const active = analysis?.fullName.toLowerCase() === repoName.toLowerCase();
              return (
                <button
                  key={repoName}
                  type="button"
                  onClick={() => handleQuickSelect(repoName)}
                  className={`rounded-lg border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                    active
                      ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                      : 'border-zinc-800/80 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  }`}
                >
                  {repoName}
                </button>
              );
            })}
          </div>
        )}

        {/* Quick Presets */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {QUICK_PRESETS.map((preset) => {
            const isActive =
              analysis?.fullName.toLowerCase() === preset.fullName.toLowerCase();
            return (
              <button
                key={preset.fullName}
                type="button"
                onClick={() => handleQuickSelect(preset.fullName)}
                className={`group flex items-start justify-between gap-2 rounded-xl border p-3 text-left transition-all ${
                  isActive
                    ? 'border-indigo-500/50 bg-indigo-500/10'
                    : 'border-zinc-800/80 bg-zinc-950/60 hover:border-zinc-700 hover:bg-zinc-900/70'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-mono text-xs font-medium text-zinc-100">
                      {preset.fullName}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-zinc-500">
                    {preset.tagline}
                  </p>
                </div>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-600 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-zinc-300" />
              </button>
            );
          })}
        </div>
      </section>

      {/* Intuitive Empty State */}
      {!analysis && (
        <section className="rounded-2xl border border-dashed border-zinc-800/90 bg-[#111114]/60 p-6">
          <div className="mx-auto max-w-3xl text-center">
            <h2 className="text-sm font-semibold text-zinc-100">
              ¿Qué descubre RepoPulse que las estrellas no cuentan?
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Elige cualquier preset arriba, pega una URL de GitHub o explora el modo demostración sin gastar cuota.
            </p>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-zinc-800/70 bg-zinc-950/60 p-4">
              <Activity className="h-4 w-4 text-emerald-400" />
              <h3 className="mt-2 text-xs font-semibold text-zinc-200">
                Issues y PRs reales separados
              </h3>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                Evita el sesgo de <code className="text-zinc-300">open_issues_count</code> y mide la absorción real mensual y los cuellos de botella en CI.
              </p>
            </div>
            <div className="rounded-xl border border-zinc-800/70 bg-zinc-950/60 p-4">
              <CalendarClock className="h-4 w-4 text-indigo-400" />
              <h3 className="mt-2 text-xs font-semibold text-zinc-200">
                Evolución temporal transparente
              </h3>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                Visualiza cómo cambia cada pilar desde 24h hasta la creación del repo con cobertura exacta de eventos.
              </p>
            </div>
            <div className="rounded-xl border border-zinc-800/70 bg-zinc-950/60 p-4">
              <SlidersHorizontal className="h-4 w-4 text-amber-400" />
              <h3 className="mt-2 text-xs font-semibold text-zinc-200">
                Diagnóstico accionable + What-If
              </h3>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                Detecta al instante qué frena la nota y simula en 1 clic cuántos puntos subiría al drenar PRs o deuda +60d.
              </p>
            </div>
          </div>

          <div className="mt-5 text-center">
            <button
              type="button"
              onClick={() => onLoadDemo()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-400"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Cargar ejemplo interactivo (Demo)
            </button>
          </div>
        </section>
      )}

      {/* Error / Rate Limit Banner */}
      {analysis?.loadingPhase === 'error' && analysis.error && (
        <RateLimitBanner
          message={analysis.error}
          isRateLimit={analysis.errorType === 'rate_limit'}
          resetAt={analysis.resetAt}
          onOpenTokenModal={onOpenTokenModal}
          onLoadDemo={() => onLoadDemo(analysis.fullName)}
        />
      )}

      {/* Initial Metadata Skeleton */}
      {analysis?.loadingPhase === 'metadata' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-zinc-800/80 bg-[#111114] p-6">
            <div className="flex items-center gap-3">
              <div className="h-11 w-11 animate-pulse rounded-xl bg-zinc-800" />
              <div className="space-y-2">
                <div className="h-5 w-48 animate-pulse rounded bg-zinc-800" />
                <div className="h-3.5 w-72 animate-pulse rounded bg-zinc-800/70" />
              </div>
            </div>
          </div>
          <KpiGrid metrics={null} health={null} loading />
        </div>
      )}

      {/* Progressive or Complete Analysis */}
      {analysis?.metadata && (
        <div className="space-y-5">
          {analysis.loadingPhase === 'metrics' && (
            <div className="flex items-center gap-2 rounded-xl border border-indigo-500/25 bg-indigo-500/10 px-3.5 py-2 text-xs text-indigo-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>
                Consultando issues reales, PRs abiertos, flujo de 30 días y Bus Factor vía GitHub Search API...
              </span>
            </div>
          )}

          <VerdictHeader
            analysis={analysis}
            isInComparator={isInComparator}
            onRefresh={() => {
              if (!analysis.metadata) return;
              onAnalyze(analysis.metadata.owner, analysis.metadata.name, true);
            }}
            onAddToComparator={onAddToComparator}
          />

          {analysis.loadingPhase === 'complete' && analysis.metrics && analysis.health && (
            <ActionableInsights
              metadata={analysis.metadata}
              metrics={analysis.metrics}
              health={analysis.health}
              onSimulatePreset={setWhatIfPreset}
            />
          )}

          <KpiGrid
            metrics={analysis.metrics}
            health={analysis.health}
            loading={analysis.loadingPhase === 'metrics'}
          />

          <PillarsBreakdown
            health={analysis.health}
            metadata={analysis.metadata}
            loading={analysis.loadingPhase === 'metrics'}
          />

          <FlowAndRiskPanel
            metrics={analysis.metrics}
            health={analysis.health}
            loading={analysis.loadingPhase === 'metrics'}
          />

          {analysis.loadingPhase === 'complete' && analysis.metrics && (
            <HealthHistoryChart
              metadata={analysis.metadata}
              metrics={analysis.metrics}
              isDemo={analysis.isDemo}
              hasToken={hasToken}
              cachedAt={analysis.cachedAt}
              onOpenTokenModal={onOpenTokenModal}
            />
          )}

          {analysis.loadingPhase === 'complete' && (
            <WhatIfSimulator
              metadata={analysis.metadata}
              metrics={analysis.metrics}
              health={analysis.health}
              externalPreset={whatIfPreset}
            />
          )}
        </div>
      )}
    </div>
  );
}
