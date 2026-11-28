import {
  Building2,
  KeyRound,
  Loader2,
  Plus,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import type { RateLimitState, RepoAnalysis, Watchlist } from '../../types/github';
import { parseOrgInput, parseRepoInput } from '../../utils/format';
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
}: ComparatorViewProps) {
  const [repoInput, setRepoInput] = useState('');
  const [orgInput, setOrgInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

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
      {/* Dual Control Panel */}
      <section className="rounded-2xl border border-zinc-800/90 bg-[#111114] p-5 sm:p-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl">
              Comparador y Escáner de Organización
            </h1>
            <p className="text-xs text-zinc-400 sm:text-sm">
              Compara varios repositorios cara a cara o escanea los más activos de una organización de GitHub.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onLoadDemoComparison}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-500/40 hover:text-indigo-300"
            >
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              Cargar org demo (storytold)
            </button>
            {items.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-400 transition-colors hover:border-rose-500/30 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Vaciar
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Add single repo */}
          <form
            onSubmit={handleAddRepoSubmit}
            className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5"
          >
            <label
              htmlFor="comparator-repo-input"
              className="mb-2 block text-xs font-medium text-zinc-300"
            >
              Añadir repositorio a la comparativa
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
                placeholder="owner/repo o URL de GitHub..."
                className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-400"
              >
                <Plus className="h-3.5 w-3.5" />
                Añadir
              </button>
            </div>
          </form>

          {/* Scan org */}
          <form
            onSubmit={handleScanOrgSubmit}
            className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <label
                htmlFor="comparator-org-input"
                className="text-xs font-medium text-zinc-300"
              >
                Escanear organización o usuario (top 10–12 activos)
              </label>
              {!rateLimit.hasToken && (
                <button
                  type="button"
                  onClick={onOpenTokenModal}
                  className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:underline"
                >
                  <KeyRound className="h-3 w-3" />
                  Token recomendado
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
                placeholder="Ej. storytold, vercel, tailwindlabs..."
                className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={isBatchScanning}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25 disabled:opacity-50"
              >
                <Building2 className="h-3.5 w-3.5" />
                Escanear Org
              </button>
            </div>
          </form>
        </div>

        {formError && <p className="mt-2.5 text-xs text-rose-400">{formError}</p>}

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
                analizados
              </span>
            </div>
            <button
              type="button"
              onClick={onCancelScan}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-400/30 bg-zinc-950/60 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-900"
            >
              <Square className="h-3 w-3 fill-current" />
              Detener
            </button>
          </div>
        )}
      </section>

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

      {/* Empty State */}
      {items.length === 0 && !isBatchScanning && (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-[#111114]/60 px-6 py-12 text-center">
          <Building2 className="mx-auto h-8 w-8 text-zinc-600" />
          <h3 className="mt-3 text-sm font-semibold text-zinc-200">
            Añade repositorios o escanea una organización
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs text-zinc-500">
            También puedes cargar una lista guardada arriba o explorar la comparativa de ejemplo con datos realistas sin gastar cuota de GitHub.
          </p>
          <button
            type="button"
            onClick={onLoadDemoComparison}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-400"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Explorar comparativa de demostración
          </button>
        </div>
      )}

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
