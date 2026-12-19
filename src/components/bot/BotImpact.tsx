import { useMemo, useState } from 'react';
import { ArrowUpRight, Focus } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useActivity } from '../../hooks/useActivity';
import { locale, tr } from '../../i18n';
import type { BotBacklogSanitationReport } from '../../types/github';
import { computeImpact, demoImpact, type ImpactGroup } from '../../utils/attribution';
import { buildSanitationBucketGrid } from '../../utils/botSanitation';
import { ActivityStatus } from '../ActorSelector';

const percent = (n: number, denominator: number) => denominator
  ? (n / denominator).toLocaleString(locale, { style: 'percent', maximumFractionDigits: 1 }) : '—';
const signed = (n: number) => n.toLocaleString(locale, { signDisplay: 'exceptZero' });

export function BotImpact({ report, group, visibleRepos, onOpen, onSolo }: {
  report: BotBacklogSanitationReport;
  group: Exclude<ImpactGroup, 'global'>;
  visibleRepos: Set<string>;
  onOpen: (repo: string) => void;
  onSolo: (repo: string) => void;
}) {
  const demo = useMemo(() => report.isDemo ? demoImpact(report) : null, [report]);
  const { data, error, retry } = useActivity(report.repos.map(r => r.repoFullName),
    report.fromMs, report.toMs, demo, true, report.batchPattern);
  const [sort, setSort] = useState<'resolved' | 'pending' | 'net'>('resolved');
  const impact = useMemo(() => {
    if (!data) return null;
    const repos = data.repos.filter(r => !visibleRepos.size || visibleRepos.has(r.name.toLowerCase()));
    const { specs } = buildSanitationBucketGrid(report.fromMs, report.toMs);
    return computeImpact({ ...data, repos }, report.resolvedQueryAuthor, group, specs);
  }, [data, report, group, visibleRepos, locale]);

  if (!report.repos.length) return <p className="text-sm text-zinc-400">{tr('No hay repositorios en la matriz. Prueba a seleccionarlos manualmente.')}</p>;
  if (!impact) return <ActivityStatus error={error} retry={retry} />;
  const { total: t, series, resolutions, rows } = impact;
  const target = group === 'target';
  const heading = target ? tr('Contribuciones de {0}', report.botHandle) : tr('Contribuciones de la comunidad');
  const hours = t.merged ? t.duration / t.merged / 3_600_000 : null;
  const cards = [
    [tr('Resoluciones'), t.resolved, tr('{0} PRs fusionados · {1} issues', t.merged, t.issues)],
    [tr('Cuota de resoluciones'), percent(t.resolved, resolutions), tr('De {0} en total', resolutions)],
    [tr('PRs aceptados'), percent(t.accepted, t.proposed), tr('{0} de {1} propuestas del periodo', t.accepted, t.proposed)],
    [tr('Tiempo medio hasta la fusión'), hours === null ? '—' :
      hours < 1 ? Math.round(hours * 60) + ' min' : hours.toLocaleString(locale, { maximumFractionDigits: 1 }) + ' h',
      tr('PRs fusionados durante el periodo')],
    [tr('Pendientes generados'), t.pending, tr('De {0} entradas del periodo', t.created)],
    [tr('Entradas menos resoluciones'), signed(t.net), tr('Balance de contribuciones')],
  ] as const;
  const categories = [
    ['target', report.botHandle, '#a5b4fc', t.target],
    ['human', tr('Humanos'), '#2dd4bf', t.human],
    ['bot', tr('Otros bots'), '#fbbf24', t.bot],
    ['unknown', tr('Sin identificar'), '#a1a1aa', t.unknown],
  ] as const;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-100">{heading}</h3>
        <span className="text-xs text-zinc-400">{rows.length === 1 ? tr('1 repositorio de la matriz') : tr('{0} repositorios de la matriz', rows.length)}
          {!report.isDemo && <> · GraphQL {data?.cost} pts</>}
        </span>
      </div>
      {rows.some(r => r.partial) && <p role="status" className="rounded-lg bg-amber-500/10 p-3 text-xs text-amber-200">
        {tr('Muestra parcial (*). Solo se cuentan los eventos recuperados.')}
      </p>}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(([name, value, note]) => (
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5" key={name}>
            <div className="text-xs text-zinc-400">{name}</div>
            <div className={`my-1 font-mono text-2xl font-semibold ${target ? 'text-indigo-200' : 'text-teal-200'}`}>{value}</div>
            <div className="text-[11px] text-zinc-400">{note}</div>
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
        <h4 className="text-sm font-medium text-zinc-200">{tr('Resoluciones por grupo')}</h4>
        <div className="my-3 flex h-2 overflow-hidden rounded-full bg-zinc-800">
          {categories.map(([id,,color,count]) => <span key={id} style={{ backgroundColor: color, width: (100 * count / (resolutions || 1)) + '%' }} />)}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
          {categories.map(([id,name,color,count]) => <span key={id} className="flex items-center gap-1.5 text-zinc-300">
            <span className="size-2 rounded-full" style={{ backgroundColor: color }} />{name}
            <strong className="font-mono">{count}</strong> {percent(count, resolutions)}
          </span>)}
        </div>
        <div className="mt-5 h-52">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={series} margin={{ top: 5, right: 4, left: -18 }}>
              <CartesianGrid stroke="#27272a" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#a1a1aa' }} minTickGap={24} />
              <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#a1a1aa' }} />
              <Tooltip cursor={{ fill: '#27272a66' }} contentStyle={{ background: '#18181b', borderColor: '#3f3f46', borderRadius: 10, fontSize: 12 }} labelStyle={{ color: '#fafafa' }} />
              <Bar dataKey="target" name={report.botHandle} fill="#a5b4fc" fillOpacity={target ? 1 : 0.55} radius={[3,3,0,0]} isAnimationActive={false} />
              <Bar dataKey="community" name={tr('Comunidad')} fill="#2dd4bf" fillOpacity={target ? 0.55 : 1} radius={[3,3,0,0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">{tr('Las barras comparan {0} con la comunidad (humanos y otros bots). Los casos sin identificar solo cuentan en el total.', report.botHandle)}</p>
      </div>
      <div className="overflow-x-auto rounded-xl border border-zinc-800">
        <table className="w-full whitespace-nowrap text-right text-xs text-zinc-300">
          <caption className="p-3 text-left font-semibold">{heading}</caption>
          <thead className="bg-zinc-900 text-zinc-400"><tr>
            <th className="p-3 text-left">{tr('Repositorio')}</th><th className="p-3">{tr('PRs fusionados')}</th><th className="p-3">Issues</th>
            {([['resolved', tr('Resoluciones')], ['pending', tr('Pendientes generados')], ['net', tr('Balance')]] as const).map(([field, title]) =>
              <th className="p-3" key={field} aria-sort={sort === field ? 'descending' : 'none'}>
                <button type="button" onClick={() => setSort(field)}>{title}{sort === field ? ' ↓' : ''}</button>
              </th>)}
          </tr></thead>
          <tbody>{[...rows].sort((a,b) => b[sort] - a[sort]).map(row => (
            <tr key={row.name} className="border-t border-zinc-800 font-mono">
              <td className="flex items-center gap-2 p-3 text-left">
                <button type="button" onClick={() => onSolo(row.name)} aria-label={tr('Aislar {0}', row.name)}><Focus className="size-4" /></button>
                <button type="button" className="inline-flex items-center gap-1 text-indigo-300" onClick={() => onOpen(row.name)}>
                  {row.name.split('/')[1]}{row.partial ? ' *' : ''}<ArrowUpRight className="size-3" />
                </button>
              </td>
              <td className="p-3">{row.merged}</td><td className="p-3">{row.issues}</td>
              <td className="p-3">{row.resolved}</td><td className="p-3">{row.pending}</td><td className="p-3">{signed(row.net)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <details className="text-xs leading-relaxed text-zinc-400">
        <summary className="cursor-pointer font-medium text-zinc-300">{tr('Cómo se atribuyen las contribuciones')}</summary>
        <p className="mt-2">{tr('Cada PR fusionado cuenta para su autor. Cada issue resuelta se asigna al autor del PR que la cerró o, sin PR, a quien la cerró. Los lotes configurados no reciben crédito.')}</p>
        <p className="mt-2">{tr('Aceptación y pendientes se calculan sobre entradas del periodo al final del intervalo. El balance resta las resoluciones del periodo, incluso de entradas anteriores. Los cierres sin fusión no son resoluciones. El cambio real de la cola se muestra en Global.')}</p>
      </details>
    </div>
  );
}
