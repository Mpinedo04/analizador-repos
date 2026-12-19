import { tr, translateLabel } from '../../i18n';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Radar,
  Trash2,
} from 'lucide-react';
import { Fragment, useState } from 'react';
import { getRepoChange } from '../../services/snapshots';
import type { ComparisonMetricKey, RepoAnalysis } from '../../types/github';
import { RepoChanges, ScoreChange } from '../Changes';
import { METRIC_OPTIONS, type MetricOption } from './metrics';

interface ComparisonTableProps {
  items: RepoAnalysis[];
  onOpenRadiography: (analysis: RepoAnalysis) => void;
  onRemoveRepo: (fullName: string) => void;
}

type SortKey = 'name' | 'delta' | ComparisonMetricKey;
const columns = METRIC_OPTIONS.filter(
  (metric) => !['globalScore', 'absorptionRate30d'].includes(metric.key)
);
const getCore = (): Array<[SortKey, string]> => [
  ['name', tr('Repositorio')],
  ['globalScore', tr('Salud')],
  ['delta', tr('Evolución')],
  ['absorptionRate30d', tr('Absorción')],
];
const scores = METRIC_OPTIONS.filter((metric) =>
  ['globalScore', 'absorptionRate30d'].includes(metric.key)
);

function Metric({ metric, item }: { metric: MetricOption; item: RepoAnalysis }) {
  return (
    <span
      className="whitespace-nowrap font-mono font-medium"
      style={{ color: metric.getColor(item) }}
    >
      {metric.format(metric.getValue(item))}
    </span>
  );
}

export function ComparisonTable({ items, onOpenRadiography, onRemoveRepo }: ComparisonTableProps) {
  const [sortKey, setSortKey] = useState<SortKey>('globalScore');
  const [asc, setAsc] = useState(false);
  const [extras, setExtras] = useState<ComparisonMetricKey[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);

  if (items.length === 0) return null;
  const toggleSort = (key: SortKey) => {
    setAsc(key === sortKey ? !asc : key === 'name');
    setSortKey(key);
  };
  const core = getCore();
  const enabled = columns.filter((metric) => extras.includes(metric.key));
  const metric = METRIC_OPTIONS.find((entry) => entry.key === sortKey);
  const rows = items
    .map((item) => {
      const ready = item.loadingPhase === 'complete' && !!item.health && !!item.metrics;
      const delta = ready ? getRepoChange(item)?.delta : undefined;
      const value = sortKey === 'delta' ? delta : metric?.getValue(item);
      return { item, ready, delta, value };
    })
    .sort((a, b) => {
      if (!a.ready || !b.ready) return Number(b.ready) - Number(a.ready);
      const dir = asc ? 1 : -1;
      if (sortKey === 'name') return a.item.fullName.localeCompare(b.item.fullName) * dir;
      if (a.value === undefined || b.value === undefined) {
        return Number(a.value === undefined) - Number(b.value === undefined);
      }
      return (a.value - b.value) * dir;
    });

  function heading(key: SortKey, label: string) {
    const Icon = sortKey !== key ? ArrowUpDown : asc ? ArrowUp : ArrowDown;
    return (
      <th
        key={key}
        scope="col"
        className="px-2 py-3 font-medium first:pl-4 first:text-left"
        aria-sort={sortKey !== key ? undefined : asc ? 'ascending' : 'descending'}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1 hover:text-white"
          onClick={() => toggleSort(key)}
        >
          {label}
          <Icon size={13} className={sortKey === key ? 'text-indigo-300' : 'opacity-60'} />
        </button>
      </th>
    );
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-zinc-800 bg-surface">
      <div className="rp-toolbar p-4">
        <h2 className="rp-label">{tr('Tabla comparativa (')}{items.length})</h2>
        <div className="flex items-center gap-2 text-xs md:hidden">
          <select
            aria-label={tr('Ordenar por')}
            value={sortKey}
            className="rounded-lg bg-zinc-800 p-2"
            onChange={(event) => toggleSort(event.target.value as SortKey)}
          >
            {core.map(([key, title]) => (
              <option key={key} value={key}>
                {title}
              </option>
            ))}
            {columns.map((col) => (
              <option key={col.key} value={col.key}>
                {col.shortLabel}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-label={tr('Invertir orden')}
            className="rp-control"
            onClick={() => setAsc(!asc)}
          >
            {asc ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
          </button>
        </div>
        <details className="text-xs text-zinc-300">
          <summary className="py-2 text-indigo-300">{tr('Columnas adicionales (')}{extras.length})</summary>
          <div className="mt-1 flex flex-wrap gap-3">
            {columns.map((col) => (
              <label key={col.key} className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-indigo-500"
                  checked={extras.includes(col.key)}
                  onChange={(event) => {
                    const add = event.target.checked;
                    setExtras(add ? [...extras, col.key] : extras.filter((k) => k !== col.key));
                    if (!add && col.key === sortKey) toggleSort('globalScore');
                  }}
                />
                {col.shortLabel}
              </label>
            ))}
          </div>
        </details>
      </div>
      <div className="overflow-x-auto">
        <table className="block w-full text-right text-xs md:table">
          <thead className="hidden bg-zinc-950/60 text-zinc-300 md:table-header-group">
            <tr>
              {core.map(([key, title]) => heading(key, title))}
              {enabled.map((col) => heading(col.key, col.shortLabel))}
              <th className="pr-4 font-medium" scope="col">
                Acciones
              </th>
            </tr>
          </thead>
          <tbody className="block md:table-row-group">
            {rows.map(({ item, ready, delta }) => {
              const name = item.fullName;
              const open = expanded.includes(name);
              const diagnosis = item.health?.diagnosis;
              const cells = [...scores.slice(0, 1), null, ...scores.slice(1), ...enabled];
              return (
                <Fragment key={name}>
                  <tr className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-zinc-800 p-4 text-left md:table-row md:text-right">
                    <td className="w-full text-left md:w-auto md:max-w-[270px] md:px-4 md:py-3">
                      <button
                        type="button"
                        disabled={!ready}
                        aria-expanded={open}
                        aria-label={tr('Detalles de {0}', name)}
                        className="flex w-full items-center gap-2 text-left hover:text-indigo-200"
                        onClick={() =>
                          setExpanded(
                            open ? expanded.filter((n) => n !== name) : [...expanded, name]
                          )
                        }
                      >
                        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        <span className="min-w-0">
                          <strong className="break-all font-mono font-medium">{name}</strong>
                          {item.isDemo && (
                            <span className="ml-1 text-[10px] text-indigo-300">Demo</span>
                          )}
                          {diagnosis && (
                            <span
                              className={`mt-1 block ${
                                diagnosis.severity === 'danger'
                                  ? 'text-rose-300'
                                  : diagnosis.severity === 'warning'
                                    ? 'text-amber-300'
                                    : 'text-emerald-300'
                              }`}
                            >
                              {translateLabel(diagnosis.label)}
                            </span>
                          )}
                        </span>
                      </button>
                    </td>
                    {ready ? (
                      cells.map((col) => (
                        <td key={col?.key ?? 'delta'} className="md:px-2 md:py-3">
                          <span className="mb-1 block text-zinc-400 md:hidden">
                            {col?.shortLabel ?? tr('Evolución')}
                          </span>
                          {col ? (
                            <Metric metric={col} item={item} />
                          ) : (
                            <ScoreChange delta={delta} />
                          )}
                        </td>
                      ))
                    ) : (
                      <td
                        colSpan={cells.length}
                        className={item.error ? 'text-rose-300' : 'text-zinc-400'}
                      >
                        {item.error || (item.loadingPhase === 'idle' ? tr('En cola…') : tr('Analizando…'))}
                      </td>
                    )}
                    <td className="ml-auto md:pr-4">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          className="rp-control"
                          onClick={() => onOpenRadiography(item)}
                          disabled={!ready}
                        >
                          <Radar size={14} /> {tr('Radiografía')}
                        </button>
                        <button
                          type="button"
                          aria-label={tr('Quitar {0}', name)}
                          onClick={() => onRemoveRepo(name)}
                          className="rounded-lg p-2 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-300"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                  {open && ready && (
                    <tr className="block bg-zinc-950/60 text-left md:table-row">
                      <td colSpan={cells.length + 2} className="block space-y-3 p-4 md:table-cell">
                        <dl className="flex flex-wrap gap-5">
                          {item.metadata?.language && (
                            <div>
                              <dt className="text-zinc-400">{tr('Lenguaje')}</dt>
                              <dd>{item.metadata.language}</dd>
                            </div>
                          )}
                          {columns.map((col) => (
                            <div key={col.key}>
                              <dt title={col.tooltip} className="text-zinc-400">
                                {col.shortLabel}
                              </dt>
                              <dd>
                                <Metric item={item} metric={col} />
                              </dd>
                            </div>
                          ))}
                        </dl>
                        <RepoChanges item={item} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
