import {
  ArrowRight,
  ArrowUpRight,
  History,
  Clock,
  Loader2,
  Search,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { getRepoChange } from '../../services/snapshots';
import { ScoreChange } from '../Changes';
import { getDemoRepoAnalysis, QUICK_PRESETS } from '../../data/demoData';
import type { RepoAnalysis } from '../../types/github';
import { parseRepoInput } from '../../utils/format';
import { RateLimitBanner } from '../RateLimitBanner';
import { QueryPanel } from '../QueryPanel';
import { KpiGrid } from './KpiGrid';
import { RepoReport } from './RepoReport';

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

  useEffect(() => {
    if (analysis?.fullName) {
      setQuery(analysis.fullName);
      setInputError(null);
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
      <QueryPanel title="Radiografía" editLabel="Buscar otro repositorio"
        result={analysis?.loadingPhase === 'complete' ? analysis.fullName + analysis.cachedAt + String(analysis.isDemo) : null}>
        <section className="rounded-2xl border border-zinc-800/90 bg-[#111114] p-5 sm:p-6">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl">
                Radiografía de repositorio
              </h1>
              <p className="text-xs text-zinc-400 sm:text-sm">
                Descubre si el equipo cierra tareas al ritmo que llegan y qué frena las revisiones.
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
                placeholder="URL o propietario/repo"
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

          <p className="mb-2 mt-4 text-xs text-zinc-400">Consultar en GitHub</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {QUICK_PRESETS.map((preset) => {
              const isActive =
                analysis?.fullName.toLowerCase() === preset.fullName.toLowerCase();
              return (
                <button
                  key={preset.fullName}
                  type="button"
                  onClick={() => handleQuickSelect(preset.fullName)}
                  className={`group flex items-start justify-between gap-2 rounded-xl border p-2.5 text-left transition-colors ${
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
                    <p className="mt-0.5 hidden truncate text-xs text-zinc-500 sm:block">
                      {preset.tagline}
                    </p>
                  </div>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-600 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-zinc-300" />
                </button>
              );
            })}
          </div>
        </section>
      </QueryPanel>

      {!analysis && <DemoPreview onOpen={onLoadDemo} />}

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

          <RepoReport
            key={analysis.fullName + String(analysis.isDemo)}
            analysis={analysis}
            hasToken={hasToken}
            isInComparator={isInComparator}
            onRefresh={() => {
              if (analysis.metadata) onAnalyze(analysis.metadata.owner, analysis.metadata.name, true);
            }}
            onOpenTokenModal={onOpenTokenModal}
            onAddToComparator={onAddToComparator}
          />
        </div>
      )}
    </div>
  );
}

function DemoPreview({ onOpen }: { onOpen: (fullName: string) => void }) {
  const item = getDemoRepoAnalysis('storytold/craft-anything');
  const change = getRepoChange(item);
  if (!change) return null;
  const { prior, current, before, after, delta } = change;
  const percent = (value: number) => value.toLocaleString('es-ES') + '%';

  return (
    <section className="rp-panel grid items-center gap-6 sm:p-6 md:grid-cols-2 md:gap-10">
      <div>
        <span className="flex items-center gap-2 text-xs font-medium text-indigo-300">
          <History size={16} /> Demo sin conexión · {item.fullName}
        </span>
        <h2 className="mt-3 text-lg font-semibold tracking-tight">¿Por qué ha bajado la nota?</h2>
        <p className="mt-1 text-sm leading-relaxed text-zinc-400">
          Hay {current.openPrs - prior.openPrs} PRs más en espera y el equipo cierra menos de la mitad de lo que entra.
          Explora cuánto pesa cada cambio y simula una mejora.
        </p>
        <button type="button" className="rp-control mt-4 text-indigo-200" onClick={() => onOpen(item.fullName)}>
          Ver radiografía de ejemplo <ArrowRight size={15} />
        </button>
      </div>
      <table className="w-full text-right font-mono text-sm">
        <thead className="font-sans text-xs text-zinc-400">
          <tr>
            <th className="text-left font-medium">Medición</th>
            <th className="font-medium">Hace 7 días</th>
            <th className="font-medium">Hoy</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800">
          <tr>
            <th scope="row" className="py-3 text-left font-sans font-medium">
              Salud <ScoreChange delta={delta} />
            </th>
            <td className="text-zinc-400">{before.globalScore}</td>
            <td className="text-lg font-semibold text-amber-300">{after.globalScore}</td>
          </tr>
          <tr>
            <th scope="row" className="py-3 text-left font-sans font-medium">PRs abiertos</th>
            <td className="text-zinc-400">{prior.openPrs}</td>
            <td>{current.openPrs}</td>
          </tr>
          <tr>
            <th scope="row" className="py-3 text-left font-sans font-medium">Absorción</th>
            <td className="text-zinc-400">{percent(before.derived.absorptionRate30d)}</td>
            <td>{percent(after.derived.absorptionRate30d)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}
