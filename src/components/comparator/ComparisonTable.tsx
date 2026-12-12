import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Loader2,
  Radar,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { RepoAnalysis } from '../../types/github';
import { formatCompactNumber, formatDecimal } from '../../utils/format';
import { getScoreTone } from '../../utils/healthScore';
import { InfoTooltip } from '../Tooltip';

interface ComparisonTableProps {
  items: RepoAnalysis[];
  onOpenRadiography: (analysis: RepoAnalysis) => void;
  onRemoveRepo: (fullName: string) => void;
}

type SortKey =
  | 'name'
  | 'stars'
  | 'globalScore'
  | 'openPrs'
  | 'openIssues'
  | 'prIssueRatio'
  | 'weightedPressure1k'
  | 'absorptionRate30d'
  | 'stalePercentage';

function textToneClass(tone: 'emerald' | 'amber' | 'rose'): string {
  if (tone === 'emerald') return 'text-emerald-300';
  if (tone === 'amber') return 'text-amber-300';
  return 'text-rose-300';
}

export function ComparisonTable({
  items,
  onOpenRadiography,
  onRemoveRepo,
}: ComparisonTableProps) {
  const [sortKey, setSortKey] = useState<SortKey>('globalScore');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const sortedItems = useMemo(() => {
    const completeRows = items.filter(
      (item) => item.loadingPhase === 'complete' && item.health && item.metrics
    );
    const incompleteRows = items.filter(
      (item) => !(item.loadingPhase === 'complete' && item.health && item.metrics)
    );

    const factor = sortDir === 'asc' ? 1 : -1;
    completeRows.sort((a, b) => {
      if (sortKey === 'name') {
        return a.fullName.localeCompare(b.fullName) * factor;
      }

      const getNum = (item: RepoAnalysis): number => {
        switch (sortKey) {
          case 'stars':
            return item.metadata?.stars ?? 0;
          case 'globalScore':
            return item.health?.globalScore ?? 0;
          case 'openPrs':
            return item.metrics?.openPrs ?? 0;
          case 'openIssues':
            return item.metrics?.openIssues ?? 0;
          case 'prIssueRatio':
            return item.health?.derived.prIssueRatio ?? 0;
          case 'weightedPressure1k':
            return item.health?.derived.weightedPressure1k ?? 0;
          case 'absorptionRate30d':
            return item.health?.derived.absorptionRate30d ?? 0;
          case 'stalePercentage':
            return item.health?.derived.stalePercentage ?? 0;
          default:
            return 0;
        }
      };

      return (getNum(a) - getNum(b)) * factor;
    });

    // Always keep pending/loading/error rows cleanly pinned at the bottom regardless of sortDir
    return [...completeRows, ...incompleteRows];
  }, [items, sortKey, sortDir]);

  if (items.length === 0) return null;

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3 w-3 text-indigo-400" />
    ) : (
      <ArrowUp className="h-3 w-3 text-indigo-400" />
    );
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-zinc-800/80 bg-[#111114]">
      <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            Tabla comparativa ({items.length})
          </h2>
          <p className="text-xs text-zinc-500">
            Pulsa cualquier columna para ordenar · Abre la radiografía para el detalle y simulador
          </p>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-800/80 bg-zinc-950/50 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              <th className="px-4 py-3">
                <button
                  type="button"
                  onClick={() => toggleSort('name')}
                  className="inline-flex items-center gap-1 hover:text-zinc-200"
                >
                  Repositorio {renderSortIcon('name')}
                </button>
              </th>
              <th className="px-3 py-3 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort('stars')}
                  className="inline-flex items-center gap-1 hover:text-zinc-200"
                >
                  Estrellas {renderSortIcon('stars')}
                </button>
              </th>
              <th className="px-3 py-3 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort('globalScore')}
                  className="inline-flex items-center gap-1 hover:text-zinc-200"
                >
                  Salud {renderSortIcon('globalScore')}
                </button>
              </th>
              <th className="px-3 py-3">Diagnóstico</th>
              <th className="px-3 py-3 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort('openPrs')}
                  className="inline-flex items-center gap-1 hover:text-zinc-200"
                >
                  PRs {renderSortIcon('openPrs')}
                </button>
              </th>
              <th className="px-3 py-3 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort('openIssues')}
                  className="inline-flex items-center gap-1 hover:text-zinc-200"
                >
                  Issues {renderSortIcon('openIssues')}
                </button>
              </th>
              <th className="px-3 py-3 text-right">
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => toggleSort('prIssueRatio')}
                    className="inline-flex items-center gap-1 hover:text-zinc-200"
                  >
                    Ratio {renderSortIcon('prIssueRatio')}
                  </button>
                  <InfoTooltip
                    text="Ratio PRs / Issues abiertos. ≤0.5x óptimo, ≤0.93x verde; >1.2x con >50 PRs alerta de cuello de botella."
                    align="right"
                  />
                </div>
              </th>
              <th className="px-3 py-3 text-right">
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => toggleSort('weightedPressure1k')}
                    className="inline-flex items-center gap-1 hover:text-zinc-200"
                  >
                    Presión {renderSortIcon('weightedPressure1k')}
                  </button>
                  <InfoTooltip
                    text="(PRs × 2 + Issues) / baseEstrellas × 1000. ≤60 verde, 61–150 ámbar, >150 rojo."
                    align="right"
                  />
                </div>
              </th>
              <th className="px-3 py-3 text-right">
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => toggleSort('absorptionRate30d')}
                    className="inline-flex items-center gap-1 hover:text-zinc-200"
                  >
                    Absorción {renderSortIcon('absorptionRate30d')}
                  </button>
                  <InfoTooltip
                    text="Cierres / entradas de los últimos 30 días. ≥100% drena la cola; ≥70% verde, 40–69% ámbar, <40% rojo."
                    align="right"
                  />
                </div>
              </th>
              <th className="px-3 py-3 text-right">
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => toggleSort('stalePercentage')}
                    className="inline-flex items-center gap-1 hover:text-zinc-200"
                  >
                    +60d {renderSortIcon('stalePercentage')}
                  </button>
                  <InfoTooltip
                    text="% de la cola abierta sin actividad en +60 días. ≤30% verde, 31–60% ámbar, >60% rojo."
                    align="right"
                  />
                </div>
              </th>
              <th className="px-4 py-3 text-right">Acciones</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-zinc-800/60">
            {sortedItems.map((item) => {
              const isBusy =
                item.loadingPhase === 'metadata' || item.loadingPhase === 'metrics';
              const score = item.health?.globalScore ?? 0;
              const tone = getScoreTone(score);

              const scoreBadge =
                tone === 'emerald'
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                  : tone === 'amber'
                    ? 'border-amber-500/30 bg-amber-500/15 text-amber-300'
                    : 'border-rose-500/30 bg-rose-500/15 text-rose-300';

              const diagBadge =
                item.health?.diagnosis.severity === 'healthy'
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                  : item.health?.diagnosis.severity === 'warning'
                    ? 'border-amber-500/25 bg-amber-500/10 text-amber-300'
                    : 'border-rose-500/25 bg-rose-500/10 text-rose-300';

              return (
                <tr
                  key={item.fullName}
                  className="transition-colors hover:bg-zinc-900/50"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      {item.metadata?.avatarUrl ? (
                        <img
                          src={item.metadata.avatarUrl}
                          alt={item.metadata.owner}
                          className="h-6 w-6 rounded-md border border-zinc-800 bg-zinc-900"
                        />
                      ) : (
                        <div className="h-6 w-6 rounded-md bg-zinc-800" />
                      )}
                      <div className="min-w-0">
                        <div className="font-mono font-medium text-zinc-100">
                          {item.fullName}
                        </div>
                        {item.metadata?.language && (
                          <div className="text-[11px] text-zinc-500">
                            {item.metadata.language}
                            {item.isDemo ? ' · demo' : ''}
                          </div>
                        )}
                      </div>
                    </div>
                  </td>

                  <td className="px-3 py-3 text-right font-mono tabular-nums text-zinc-300">
                    {item.metadata ? formatCompactNumber(item.metadata.stars) : '—'}
                  </td>

                  {isBusy ? (
                    <td colSpan={8} className="px-3 py-3 text-zinc-400">
                      <span className="inline-flex items-center gap-2 text-xs">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
                        {item.loadingPhase === 'metadata'
                          ? 'Cargando repositorio...'
                          : 'Calculando PRs, issues reales y flujo 30d...'}
                      </span>
                    </td>
                  ) : item.loadingPhase === 'error' ? (
                    <td colSpan={8} className="px-3 py-3 text-rose-300">
                      <span className="inline-flex items-center gap-1.5 text-xs">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate max-w-md">{item.error}</span>
                      </span>
                    </td>
                  ) : item.health && item.metrics ? (
                    <>
                      <td className="px-3 py-3 text-right">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 font-mono font-semibold tabular-nums ${scoreBadge}`}
                        >
                          {score}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-block whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${diagBadge}`}
                        >
                          {item.health.diagnosis.label}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-zinc-200">
                        {formatCompactNumber(item.metrics.openPrs)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-zinc-200">
                        {formatCompactNumber(item.metrics.openIssues)}
                      </td>
                      <td
                        className={`px-3 py-3 text-right font-mono tabular-nums ${
                          item.health.derived.prIssueRatio > 1.2 && item.metrics.openPrs > 50
                            ? 'text-rose-300'
                            : textToneClass(
                                getScoreTone(Math.round(item.health.pillars.scoreEquilibrio))
                              )
                        }`}
                      >
                        {formatDecimal(item.health.derived.prIssueRatio, 2)}x
                      </td>
                      <td
                        className={`px-3 py-3 text-right font-mono tabular-nums ${
                          item.health.derived.weightedPressure1k <= 60
                            ? 'text-emerald-300'
                            : item.health.derived.weightedPressure1k <= 150
                              ? 'text-amber-300'
                              : 'text-rose-300'
                        }`}
                      >
                        {formatDecimal(item.health.derived.weightedPressure1k, 1)}
                      </td>
                      <td
                        className={`px-3 py-3 text-right font-mono tabular-nums ${textToneClass(
                          getScoreTone(Math.round(item.health.pillars.scoreAbsorcion))
                        )}`}
                      >
                        {Math.round(item.health.derived.absorptionRate30d)}%
                      </td>
                      <td
                        className={`px-3 py-3 text-right font-mono tabular-nums ${textToneClass(
                          getScoreTone(Math.round(item.health.pillars.scoreFrescura))
                        )}`}
                      >
                        {Math.round(item.health.derived.stalePercentage)}%
                      </td>
                    </>
                  ) : (
                    <td colSpan={8} className="px-3 py-3 text-zinc-500">
                      En cola...
                    </td>
                  )}

                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={item.loadingPhase !== 'complete'}
                        onClick={() => onOpenRadiography(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition-colors hover:border-indigo-500/40 hover:text-indigo-300 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Radar className="h-3 w-3" />
                        Radiografía
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveRepo(item.fullName)}
                        aria-label={`Quitar ${item.fullName}`}
                        className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-rose-500/10 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
