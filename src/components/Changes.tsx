import { tr, translateLabel, locale } from '../i18n';
import { ArrowDownRight, ArrowUpRight, History, Minus } from 'lucide-react';
import { getBotChange, getRepoChange } from '../services/snapshots';
import type { BotMonitorReport, BotRangePreset, RepoAnalysis } from '../types/github';

const date = (at: number) =>
  new Date(at).toLocaleString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const number = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 });
const signed = (value: number) => (value > 0 ? '+' : '') + number(value);

export function ScoreChange({ delta }: { delta?: number }) {
  if (delta === undefined)
    return (
      <span className="text-zinc-500" title={tr('Sin medición anterior')}>
        —
      </span>
    );
  const Icon = delta > 0 ? ArrowUpRight : delta < 0 ? ArrowDownRight : Minus;
  const tone =
    delta > 0
      ? 'text-emerald-300 bg-emerald-400/10'
      : delta < 0
        ? 'text-rose-300 bg-rose-400/10'
        : 'text-zinc-300 bg-zinc-800';
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-1 font-mono text-xs font-semibold ${tone}`}
    >
      <Icon aria-hidden className="h-3.5 w-3.5" />
      {signed(delta)}
      <span className="sr-only"> {tr('puntos de cambio')}</span>
    </span>
  );
}

export function RepoChanges({ item }: { item: RepoAnalysis }) {
  const change = getRepoChange(item);
  if (!change) {
    return (
      <p className="flex items-center gap-2 text-xs text-zinc-400">
        <History className="h-4 w-4 shrink-0" />
        {item.metrics?.partial
          ? tr('Muestra parcial. Esta consulta queda fuera del historial de cambios.')
          : tr('Sin comparación anterior. Aquí verás los cambios entre dos análisis completos guardados en este navegador.')}
      </p>
    );
  }
  const { prior, current, before, after, delta, contributions } = change;
  const leader = contributions[0];
  const metrics = [
    [tr('PRs abiertos'), prior.openPrs, current.openPrs, ''],
    [tr('Issues abiertos'), prior.openIssues, current.openIssues, ''],
    [
      tr('Absorción en 30 días'),
      before.derived.absorptionRate30d,
      after.derived.absorptionRate30d,
      '%',
    ],
    [tr('Ratio PR/Issue'), before.derived.prIssueRatio, after.derived.prIssueRatio, '×'],
    [
      tr('Cola sin actividad +60 d'),
      before.derived.stalePercentage,
      after.derived.stalePercentage,
      '%',
    ],
    [tr('Estrellas'), prior.stars, current.stars, ''],
  ] as const;
  return (
    <details className="group rounded-xl border border-indigo-400/20 bg-indigo-400/[0.05] px-4">
      <summary className="rp-toolbar list-none py-3 text-xs text-zinc-300">
        <span className="flex flex-wrap items-center gap-2">
          <History className="h-4 w-4 text-indigo-300" />
          <strong className="text-sm text-indigo-100">{tr('¿Qué ha cambiado?')}</strong>
          <span className="font-mono">
            {before.globalScore} → {after.globalScore}
          </span>
          <ScoreChange delta={delta} />
        </span>
        <span>{item.isDemo ? tr('Demo · hace 7 días') : tr('Desde el ') + date(prior.at)}</span>
        <span className="font-medium text-indigo-300 group-open:hidden">{tr('Ver desglose ↓')}</span>
        <span className="hidden font-medium text-indigo-300 group-open:inline">{tr('Cerrar ↑')}</span>
      </summary>
      <div className="space-y-3 border-t border-indigo-400/15 py-4 text-sm text-zinc-300">
        {before.diagnosis.label !== after.diagnosis.label && (
          <p>
            {tr('Diagnóstico anterior ·')} {translateLabel(before.diagnosis.label)} →{' '}
            <strong>{translateLabel(after.diagnosis.label)}</strong>
          </p>
        )}
        <p>
          {Math.abs(leader.points) >= 0.05
            ? tr('El mayor cambio viene de «{0}» ({1} puntos).', translateLabel(leader.label), signed(Math.round(leader.points * 10) / 10))
            : tr('Los cinco pilares se mantienen prácticamente iguales.')}
        </p>
        <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          <div>
            {metrics.map(([label, a, b, suffix]) => (
              <div key={label} className="rp-toolbar border-b border-zinc-800 py-1.5 text-xs">
                <span>{translateLabel(label)}</span>
                <span className={`font-mono ${a === b ? 'text-zinc-400' : 'text-zinc-100'}`}>
                  {number(a)}
                  {suffix} → {number(b)}
                  {suffix}
                </span>
              </div>
            ))}
          </div>
          <div>
            <p className="mb-1 text-xs text-zinc-400">
              {tr('Aportación al cambio de nota · puntos aproximados')}
            </p>
            {contributions.map(({ label, points }) => {
              const amount = Math.round(points * 10) / 10;
              const color = amount < 0 ? 'bg-rose-400' : 'bg-emerald-400';
              return (
                <div
                  key={label}
                  className="grid grid-cols-[7rem_1fr_3rem] items-center gap-2 py-1.5 text-xs"
                >
                  <span>{translateLabel(label)}</span>
                  <div className="relative h-2 rounded-full bg-zinc-800">
                    <div className="absolute -top-1 left-1/2 h-4 border-l border-zinc-500" />
                    <div
                      className={`absolute h-full rounded-full ${color}`}
                      style={{
                        [amount < 0 ? 'right' : 'left']: '50%',
                        width: `${(50 * Math.abs(amount)) / Math.max(1, Math.abs(leader.points), Math.abs(amount))}%`,
                      }}
                    />
                  </div>
                  <span className="text-right font-mono">{signed(amount)}</span>
                </div>
              );
            })}
          </div>
        </div>
        <p className="text-xs text-zinc-400">
          {date(prior.at)} → {date(current.at)} ·{' '}
          {item.isDemo ? tr('Comparación simulada') : tr('Historial local')}
        </p>
      </div>
    </details>
  );
}

export function PortfolioChanges({
  items,
  onSelect,
}: {
  items: RepoAnalysis[];
  onSelect: (name: string) => void;
}) {
  const rows = items
    .flatMap((item) => {
      const change = getRepoChange(item);
      return change ? [{ item, ...change }] : [];
    })
    .sort((a, b) => a.delta - b.delta);
  const improved = rows.filter((r) => r.delta > 0).length;
  const declined = rows.filter((r) => r.delta < 0).length;
  return (
    <div className="space-y-2">
      <div className="rp-toolbar text-xs">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-indigo-300" />
          <h2 className="rp-label">{tr('¿Qué ha cambiado?')}</h2>
          {items.every((i) => i.isDemo) && (
            <span className="text-indigo-300">{tr('Demo · hace 7 días')}</span>
          )}
        </div>
        {rows.length > 0 && (
          <span className="text-zinc-400">
            {improved} {tr('mejoran ·')} {declined} {tr('empeoran ·')} {rows.length - improved - declined} {tr('sin cambio')}
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {rows.map(({ item, prior, before, delta, after }) => (
          <button
            type="button"
            key={item.fullName}
            onClick={() => onSelect(item.fullName)}
            title={tr('Desde el {0} · Ver cambios de {1}', date(prior.at), item.fullName)}
            className="rp-mover flex max-w-full items-center gap-2 rounded-lg border border-[#302f40] bg-[#171722] p-1.5 pl-3 text-xs hover:border-indigo-400/60 hover:bg-[#222235]"
          >
            <span className="truncate">{item.metadata?.name}</span>
            <span className="whitespace-nowrap font-mono text-zinc-400">
              {before.globalScore} → {after.globalScore}
            </span>
            <ScoreChange delta={delta} />
          </button>
        ))}
      </div>
      {rows.length < items.length && (
        <p className="text-xs text-zinc-400">
          {tr('Sin dos mediciones completas en este navegador para')} {items.length - rows.length} {tr('de')}{' '}
          {items.length} {tr('repositorios.')}
        </p>
      )}
    </div>
  );
}

export function BotChanges({
  report,
  range,
  filtered,
}: {
  report: BotMonitorReport;
  range: BotRangePreset;
  filtered: boolean;
}) {
  const change = getBotChange(report, range);
  const partial = report.truncated || report.samplingStrategy === 'recent_only';
  return (
    <div className="rp-bot-changes flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-300">
      <span className="inline-flex items-center gap-2 font-semibold text-indigo-200">
        <History className="h-4 w-4" /> {tr('Cambios del bot')}
      </span>
      {filtered ? (
        tr('Muestra todos los repositorios para comparar informes.')
      ) : partial ? (
        tr('Muestra parcial, excluida del historial.')
      ) : !change ? (
        tr('Se necesitan dos informes completos del mismo alcance, rango y cobertura.')
      ) : (
        <>
          <span>{report.isDemo ? tr('Demo · hace 7 días') : tr('Desde el ') + date(change.prior.at)}</span>
          {(['prsCreated', 'prsMerged'] as const).map((key) => (
            <span key={key}>
              {key === 'prsCreated' ? tr('PRs creados') : tr('PRs fusionados')}{' '}
              <strong className="font-mono text-zinc-100">
                {change.prior[key]} → {change.current[key]} (
                {signed(change.current[key] - change.prior[key])})
              </strong>
            </span>
          ))}
        </>
      )}
    </div>
  );
}
