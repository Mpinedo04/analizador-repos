import { type Message, tr } from '../../i18n';
import { PortfolioSummary } from '../PortfolioSummary';
import { DemoSpotlight } from '../DemoSpotlight';
import { Building2, ImageDown, KeyRound, Loader2, Plus, Square, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { RateLimitState, RepoAnalysis, Watchlist } from '../../types/github';
import { parseOrgInput, parseRepoInput } from '../../utils/format';
import { QueryPanel } from '../QueryPanel';
import { RateLimitBanner } from '../RateLimitBanner';
import { ComparisonChart } from './ComparisonChart';
import { ComparisonTable } from './ComparisonTable';
import { WatchlistBar } from './WatchlistBar';

interface ComparatorViewProps {
  items: RepoAnalysis[];
  watchlists: Watchlist[];
  rateLimit: RateLimitState;
  isBatchScanning: boolean;
  scanProgress: { completed: number; total: number; label: string } | null;
  batchError: { message: string; isRateLimit: boolean; resetAt?: number | null } | null;
  onAddRepo: (owner: string, repo: string) => void;
  onScanOrg: (orgName: string) => void;
  onCancelScan: () => void;
  onRemoveRepo: (fullName: string) => void;
  onClearAll: () => void;
  onLoadWatchlist: (watchlist: Watchlist) => void;
  onSaveWatchlist: (name: string) => void;
  onDeleteWatchlist: (id: string) => void;
  onOpenRadiography: (analysis: RepoAnalysis) => void;
  onLoadDemoComparison: () => void;
  onOpenTokenModal: () => void;
  onOpenShareCard?: (items: RepoAnalysis[]) => void;
}

export function ComparatorView({
  items,
  watchlists,
  rateLimit,
  isBatchScanning,
  scanProgress,
  batchError,
  onAddRepo,
  onScanOrg,
  onCancelScan,
  onRemoveRepo,
  onClearAll,
  onLoadWatchlist,
  onSaveWatchlist,
  onDeleteWatchlist,
  onOpenRadiography,
  onLoadDemoComparison,
  onOpenTokenModal,
  onOpenShareCard,
}: ComparatorViewProps) {
  const [repoInput, setRepoInput] = useState('');
  const [orgInput, setOrgInput] = useState('');
  const [formError, setFormError] = useState<Message | null>(null);

  const summary = useMemo(() => {
    const completed = items.filter(
      (i) => i.loadingPhase === 'complete' && i.health && i.metrics && i.metadata
    );
    if (completed.length < 2) return null;

    const avgScore = Math.round(
      completed.reduce((acc, i) => acc + (i.health?.globalScore ?? 0), 0) / completed.length
    );
    // Single deterministic sort with secondary tie-breakers so best !== worst even on score ties
    const ranked = [...completed].sort((a, b) => {
      const scoreDiff = (b.health?.globalScore ?? 0) - (a.health?.globalScore ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      const absDiff =
        (b.health?.derived.absorptionRate30d ?? 0) - (a.health?.derived.absorptionRate30d ?? 0);
      if (absDiff !== 0) return absDiff;
      return (b.metrics?.closed30d ?? 0) - (a.metrics?.closed30d ?? 0);
    });
    const best = ranked[0];
    const worst = ranked[ranked.length - 1];
    const totalPrs = completed.reduce((acc, i) => acc + (i.metrics?.openPrs ?? 0), 0);

    return { avgScore, best, worst, totalPrs, count: completed.length };
  }, [items]);

  const handleAddRepoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseRepoInput(repoInput);
    if (!parsed) {
      setFormError('Escribe un repositorio válido como owner/repo o una URL de GitHub.');
      return;
    }
    setFormError(null);
    setRepoInput('');
    onAddRepo(parsed.owner, parsed.repo);
  };

  const handleScanOrgSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseOrgInput(orgInput);
    if (!parsed) {
      setFormError('Escribe el nombre de una organización o usuario válido (ej. storytold).');
      return;
    }
    setFormError(null);
    onScanOrg(parsed);
  };

  return (
    <div className="space-y-5">
      <QueryPanel
        mode="comparator"
        demoLabel={tr('Cargar org demo (storytold)')}
        onDemo={onLoadDemoComparison}
        actions={
          items.length > 0 && (
            <div className="inline-flex items-center gap-3">
              {onOpenShareCard && items.some((item) => item.loadingPhase === 'complete') && (
                <button
                  type="button"
                  onClick={() => onOpenShareCard(items)}
                  title={tr('Previsualizar y exportar tarjeta PNG 3D con el ranking del comparador')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1 text-xs font-medium text-indigo-200 transition-colors hover:border-indigo-400/60 hover:bg-indigo-500/20 hover:text-white"
                >
                  <ImageDown size={14} />
                  {tr('Tarjeta PNG')}
                </button>
              )}
              <button
                type="button"
                onClick={onClearAll}
                className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-rose-300"
              >
                <Trash2 size={15} />
                {tr('Vaciar')}
              </button>
            </div>
          )
        }
        title={tr('Comparador')}
        editLabel={tr('Añadir o gestionar repos')}
        result={
          !isBatchScanning && items.some((item) => item.loadingPhase === 'complete')
            ? items.map((item) => item.fullName + item.cachedAt).join('|')
            : null
        }
      >
        <section className="rp-panel rp-fields">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-8">
            {/* Add single repo */}
            <form onSubmit={handleAddRepoSubmit} className="min-w-0">
              <label
                htmlFor="comparator-repo-input"
                className="mb-2 block text-xs font-medium text-zinc-300"
              >
                {tr('Repositorio de GitHub')}
              </label>
              <div className="flex gap-2">
                <input
                  id="comparator-repo-input"
                  type="text"
                  value={repoInput}
                  onChange={(e) => {
                    setRepoInput(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={tr('URL o usuario/repo')}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-400"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {tr('Añadir')}
                </button>
              </div>
            </form>

            {/* Scan org */}
            <form onSubmit={handleScanOrgSubmit} className="min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <label htmlFor="comparator-org-input" className="text-xs font-medium text-zinc-300">
                  {tr('Org. o usuario · Top')} {rateLimit.hasToken ? 12 : 3}
                </label>
                {!rateLimit.hasToken && (
                  <button
                    type="button"
                    onClick={onOpenTokenModal}
                    className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:underline"
                  >
                    <KeyRound className="h-3 w-3" />
                    {tr('Top 12 con token')}
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  id="comparator-org-input"
                  type="text"
                  value={orgInput}
                  onChange={(e) => {
                    setOrgInput(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={tr('Nombre o URL')}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isBatchScanning}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25 disabled:opacity-50"
                >
                  <Building2 className="h-3.5 w-3.5" />
                  {tr('Escanear')}
                </button>
              </div>
            </form>
          </div>

          {formError && <p className="mt-2.5 text-xs text-rose-400">{tr(formError)}</p>}

          {/* Active scan progress bar */}
          {isBatchScanning && scanProgress && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5">
              <div className="flex items-center gap-2.5 text-xs text-indigo-200">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                <span>
                  {scanProgress.label} ·{' '}
                  <strong className="font-mono">
                    {scanProgress.completed}/{scanProgress.total}
                  </strong>{' '}
                  {tr('analizados')}
                </span>
              </div>
              <button
                type="button"
                onClick={onCancelScan}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-400/30 bg-zinc-950/60 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-900"
              >
                <Square className="h-3 w-3 fill-current" />
                {tr('Detener')}
              </button>
            </div>
          )}
        </section>
      </QueryPanel>

      {/* Watchlists */}
      <WatchlistBar
        watchlists={watchlists}
        currentRepos={items.map((i) => i.fullName)}
        onLoadWatchlist={onLoadWatchlist}
        onSaveWatchlist={onSaveWatchlist}
        onDeleteWatchlist={onDeleteWatchlist}
      />

      {/* Batch Rate Limit / Error Banner */}
      {batchError && (
        <RateLimitBanner
          message={batchError.message}
          isRateLimit={batchError.isRateLimit}
          resetAt={batchError.resetAt}
          onOpenTokenModal={onOpenTokenModal}
          onLoadDemo={onLoadDemoComparison}
        />
      )}

      {items.length === 0 && !isBatchScanning && (
        <DemoSpotlight mode="comparator" onOpen={onLoadDemoComparison} />
      )}

      {summary && <PortfolioSummary summary={summary} onOpen={onOpenRadiography} />}

      {/* Interactive Chart */}
      <ComparisonChart items={items} onSelectRepo={onOpenRadiography} />

      {/* Sortable Comparison Table */}
      <ComparisonTable
        items={items}
        onOpenRadiography={onOpenRadiography}
        onRemoveRepo={onRemoveRepo}
      />
    </div>
  );
}
