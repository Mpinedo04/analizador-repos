import { type Message, tr, translateLabel } from '../../i18n';
import {
  ArrowRight,
  ArrowUpRight,
  Aperture,
  Box,
  Gamepad2,
  Github,
  Clock,
  Loader2,
  Search,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { DemoSpotlight } from '../DemoSpotlight';
import { QUICK_PRESETS } from '../../data/demoData';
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
  onOpenShareCard?: (analysis: RepoAnalysis) => void;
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
  onOpenShareCard,
}: RadiographyViewProps) {
  const [query, setQuery] = useState(analysis?.fullName ?? '');
  const [inputError, setInputError] = useState<Message | null>(null);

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

  const isLoading = analysis?.loadingPhase === 'metadata' || analysis?.loadingPhase === 'metrics';

  const isInComparator = Boolean(
    analysis && comparedRepoNames.has(analysis.fullName.toLowerCase())
  );

  return (
    <div className="space-y-6">
      <QueryPanel
        mode="radiography"
        demoLabel={tr('Probar modo demo')}
        onDemo={() => onLoadDemo(analysis?.fullName)}
        title={tr('Radiografía')}
        editLabel={tr('Buscar otro repositorio')}
        result={
          analysis?.loadingPhase === 'complete'
            ? analysis.fullName + analysis.cachedAt + String(analysis.isDemo)
            : null
        }
      >
        <section className="rp-lookup">
          <form onSubmit={handleSubmit} className="rp-search">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (inputError) setInputError(null);
                }}
                placeholder={tr('URL o usuario/repo')}
                aria-label={tr('Repositorio de GitHub')}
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
                  {tr('Analizando...')}
                </>
              ) : (
                <>
                  {tr('Analizar')} <ArrowRight size={17} />
                </>
              )}
            </button>
          </form>

          {inputError && <p className="mt-2 text-xs text-rose-400">{tr(inputError)}</p>}

          {/* Recent analyzed repos */}
          {recentRepos.length > 0 && (
            <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500">
                <Clock className="h-3 w-3" />
                {tr('Recientes:')}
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

          <h2 className="mt-6 mb-3 flex items-center gap-2 text-sm font-medium text-zinc-300">
            <Github size={16} /> {tr('Consultar en GitHub')}
          </h2>
          <div className="rp-presets">
            {QUICK_PRESETS.map((preset, index) => {
              const Icon = [Aperture, Box, Gamepad2][index] ?? Box;
              const [owner, name] = preset.fullName.split('/');
              return (
                <button
                  key={preset.fullName}
                  type="button"
                  onClick={() => handleQuickSelect(preset.fullName)}
                >
                  <span className="rp-preset-icon">
                    <Icon size={21} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">
                      <span className="font-normal text-zinc-400">{owner} / </span>
                      {name}
                    </span>
                    <span className="mt-1 block truncate text-xs text-zinc-400">
                      {translateLabel(preset.tagline)}
                    </span>
                  </span>
                  <ArrowUpRight size={17} className="shrink-0 text-zinc-500" />
                </button>
              );
            })}
          </div>
        </section>
      </QueryPanel>

      {!analysis && (
        <DemoSpotlight mode="radiography" onOpen={() => onLoadDemo('storytold/craft-anything')} />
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
                {tr('Consultando issues reales, PRs abiertos, flujo de 30 días y Bus Factor vía GitHub Search API...')}
              </span>
            </div>
          )}

          <RepoReport
            key={analysis.fullName + String(analysis.isDemo)}
            analysis={analysis}
            hasToken={hasToken}
            isInComparator={isInComparator}
            onRefresh={() => {
              if (analysis.metadata)
                onAnalyze(analysis.metadata.owner, analysis.metadata.name, true);
            }}
            onOpenTokenModal={onOpenTokenModal}
            onAddToComparator={onAddToComparator}
            onOpenShareCard={onOpenShareCard}
          />
        </div>
      )}
    </div>
  );
}
