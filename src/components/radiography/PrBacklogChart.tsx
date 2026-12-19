import { tr, locale } from '../../i18n';
import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Sparkles } from 'lucide-react';
import {
  Bar, CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { fetchPrBacklog, GitHubApiError } from '../../services/githubApi';
import type { PrBacklog, RepoHistoryBundle, RepoMetadata } from '../../types/github';
import { formatCompactNumber } from '../../utils/format';
import { localPrBacklog, prTimeline, signed, utcDate, type PrPoint } from '../../utils/prBacklog';
import { InfoTooltip } from '../Tooltip';
import { PrClosureDetail } from './PrClosureDetail';

interface Props {
  metadata: RepoMetadata;
  open: number | null;
  history: RepoHistoryBundle | null;
  graphql: boolean;
  loadingHistory: boolean;
  onOpenTokenModal: () => void;
}

const colors = { created: '#a69bff', merged: '#42d8ad', unmerged: '#f5b765', open: '#84d6ff', unknown: '#9090a5' };
const tick = { fill: '#aaaabc', fontSize: 11 };
const label = (ms: number) => new Date(ms).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });

function DayTooltip({ active, payload }: { active?: boolean; payload?: { payload?: PrPoint }[] }) {
  const day = payload?.[0]?.payload;
  if (!active || !day) return null;
  return (
    <div className="max-w-[200px] space-y-1 rounded-xl border border-zinc-700 bg-[#191923] p-3 text-xs text-zinc-200 shadow-xl">
      <strong>{label(day.startMs)} {day.partial && tr('· parcial')}</strong>
      <p style={{ color: colors.created }}>{day.created} {day.created === 1 ? tr('entrada') : tr('entradas')}</p>
      {day.merged == null ? <p>{day.closed} {day.closed === 1 ? tr('cierre') : tr('cierres')}</p> : <>
        <p style={{ color: colors.merged }}>{day.merged} {tr('con merge')}</p>
        <p style={{ color: colors.unmerged }}>{day.unmerged} {tr('sin merge')}</p>
      </>}
      <p className="font-semibold">Balance {signed(day.net)}</p>
      {day.open != null && <p style={{ color: colors.open }}>{day.open} {tr('abiertos al final')}</p>}
      {day.signals.map(s => <p key={s} className="border-t border-zinc-700 pt-1">{s}</p>)}
    </div>
  );
}

function PrChart({ points, selected, select }: {
  points: PrPoint[]; selected: PrPoint; select: (date: string) => void;
}) {
  const hasOpen = points.some(p => p.open != null);
  const unknown = points.some(p => p.unknown > 0);
  const sum = (field: 'created' | 'merged' | 'unmerged' | 'unknown') =>
    points.reduce((n, d) => n + (d[field] ?? 0), 0);
  const legend: [string, string, number | null][] = [
    [tr('Entradas'), colors.created, sum('created')],
    [tr('Con merge'), colors.merged, sum('merged')],
    [tr('Sin merge'), colors.unmerged, sum('unmerged')],
  ];
  if (unknown) legend.push([tr('Cierre sin clasificar'), colors.unknown, sum('unknown')]);
  if (hasOpen) legend.push([tr('Abiertos al final'), colors.open, points[points.length - 1].open]);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-300">
        {legend.map(([title, color, value]) => (
          <span key={title} className="inline-flex items-center gap-1.5">
            <i className={color === colors.open ? 'h-0.5 w-4' : 'h-2 w-2 rounded-sm'} style={{ backgroundColor: color }} />
            {title} <b className="font-mono font-medium text-zinc-100">{value}</b>
          </span>
        ))}
        {points.some(p => p.signals.length) && <span className="inline-flex items-center gap-1.5">
          <i className="h-2 w-2 rounded-full bg-white ring-2 ring-violet-400/40" />{tr('Señal')}
        </span>}
      </div>
      <div className="h-56 cursor-pointer sm:h-64">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 12, right: 2, left: 0 }}
            onClick={state => { if (state?.activeLabel) select(String(state.activeLabel)); }}>
            <CartesianGrid stroke="#2b2b39" strokeDasharray="3 4" vertical={false} />
            <XAxis dataKey="date" tick={tick} tickLine={false} axisLine={false} minTickGap={8}
              tickFormatter={d => d.slice(8) + '/' + d.slice(5, 7)} />
            <YAxis yAxisId="flow" width={36} tick={tick} tickFormatter={formatCompactNumber}
              axisLine={false} tickLine={false} allowDecimals={false} />
            {hasOpen && <YAxis yAxisId="open" orientation="right" width={46} tick={{ ...tick, fill: colors.open }}
              domain={['auto', 'auto']} axisLine={false} tickLine={false} allowDecimals={false} />}
            <Tooltip content={<DayTooltip />} cursor={{ fill: '#ffffff08' }} />
            <ReferenceLine yAxisId="flow" x={selected.date} stroke="#b899ff" strokeDasharray="3 3" />
            <Bar yAxisId="flow" dataKey="created" fill={colors.created} radius={[3, 3, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            <Bar yAxisId="flow" dataKey="merged" stackId="out" fill={colors.merged} maxBarSize={24} isAnimationActive={false} />
            <Bar yAxisId="flow" dataKey="unmerged" stackId="out" fill={colors.unmerged} maxBarSize={24} isAnimationActive={false} />
            {unknown && <Bar yAxisId="flow" dataKey="unknown" stackId="out" fill={colors.unknown} maxBarSize={24} isAnimationActive={false} />}
            {hasOpen && <Line yAxisId="open" dataKey="open" stroke={colors.open} strokeWidth={2.5}
              dot={{ r: 3, fill: '#14141c' }} activeDot={{ r: 5 }} isAnimationActive={false} />}
            {points.filter(d => d.signals.length).map(d => (
              <ReferenceDot key={d.date} x={d.date} y={d.open ?? Math.max(d.created, d.closed)}
                yAxisId={d.open == null ? 'flow' : 'open'} r={5} fill="white" stroke="#9971ed" strokeWidth={2} />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}

function PrResults({ data, limit, history, metadata, exclude, picked, setPicked }: {
  data: PrBacklog; limit: number; history: RepoHistoryBundle | null; metadata: RepoMetadata; exclude: boolean;
  picked: string; setPicked: (date: string) => void;
}) {
  const points = useMemo(() => prTimeline(data, limit), [data, limit, locale]);
  if (!points.length) return <p>{tr('No hay días con cobertura suficiente.')}</p>;
  const highlight = points.reduce((a, b) => Math.abs(b.net) >= Math.abs(a.net) ? b : a);
  const day = points.find(p => p.date === picked) ?? highlight;
  const index = points.indexOf(day);
  const first = points[0];
  const last = points[points.length - 1];
  const net = points.reduce((sum, d) => sum + d.net, 0);
  const start = first.open == null ? null : first.open - first.net;
  return (
    <>
      <div className="rp-toolbar">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <strong className="font-mono text-2xl tracking-tight text-white">{signed(net)} PRs</strong>
          <span className="text-sm text-zinc-300">
            {start != null && start >= 0 && last.open != null ? tr('De {0} a {1} abiertos', start, last.open) : tr('Balance del periodo')}
          </span>
          <span className="text-xs text-zinc-400">{first !== last && label(first.startMs) + ' – '}{label(last.endMs)} · UTC{last.partial && (first === last ? tr(' · día parcial') : tr(' · último día parcial'))}</span>
        </div>
        {points.length > 1 && highlight.net !== 0 && <button type="button" className="inline-flex items-center gap-1.5 text-xs text-violet-300 hover:text-violet-100"
          onClick={() => setPicked(highlight.date)}>
          <Sparkles size={14} />{tr('Mayor cambio ·')} {label(highlight.startMs)} ({signed(highlight.net)})
        </button>}
      </div>
      <PrChart points={points} selected={day} select={setPicked} />
      <div className="space-y-3 rounded-xl border border-violet-400/20 bg-violet-400/[0.045] p-3 sm:p-4">
        <div className="rp-toolbar">
          <div className="flex items-center gap-1">
            <button type="button" className="rp-control !px-2" aria-label={tr('Día anterior')} disabled={!index}
              onClick={() => setPicked(points[index - 1].date)}><ChevronLeft size={15} /></button>
            <select className="rp-control max-w-[174px]" aria-label={tr('Día a investigar')} value={day.date} onChange={e => setPicked(e.target.value)}>
              {points.map(p => <option key={p.date} value={p.date}>{label(p.startMs)} · {signed(p.net)}{p.signals.length ? ' ●' : ''}</option>)}
            </select>
            <button type="button" className="rp-control !px-2" aria-label={tr('Día siguiente')} disabled={index === points.length - 1}
              onClick={() => setPicked(points[index + 1].date)}><ChevronRight size={15} /></button>
          </div>
          <span className="text-xs text-zinc-400">
            {day.partial ? tr('Día parcial · {0}–{1} UTC', new Date(day.startMs).toISOString().slice(11, 16), new Date(day.endMs).toISOString().slice(11, 16)) : tr('Selecciona otro día en la gráfica')}
          </span>
        </div>
        <p className="text-sm leading-relaxed text-zinc-300" aria-live="polite">
          <strong className="text-zinc-50">{day.net === 0 ? tr('Sin cambio neto.') : tr('La cola {0} en {1} {2}.', day.net < 0 ? tr('bajó') : tr('subió'), Math.abs(day.net), Math.abs(day.net) === 1 ? 'PR' : 'PRs')}</strong>{' '}
          {tr('Entradas')} <b style={{ color: colors.created }}>{day.created}</b> {tr('· Cierres')} {day.closed}
          {day.merged != null && <> (<b style={{ color: colors.merged }}>{day.merged} {tr('con merge')}</b> {tr('y')} <b style={{ color: colors.unmerged }}>{day.unmerged} {tr('sin merge')}</b>)</>}.
        </p>
        {day.signals.map(s => <p key={s} className="flex items-center gap-2 text-xs text-violet-200"><Sparkles size={14} className="shrink-0" />{s}</p>)}
        {day.closed > 0 && <PrClosureDetail key={day.date + exclude} day={day} fullName={metadata.fullName} history={history} exclude={exclude} />}
      </div>
      <p className="text-xs leading-relaxed text-zinc-400">
        {first.open == null ? tr('Faltan datos para reconstruir toda la cola. ') : ''}
        {tr('El balance cuenta entradas menos cierres. La cola es una estimación porque GitHub solo devuelve el último cierre de cada PR.')}
      </p>
    </>
  );
}

export function PrBacklogChart({ metadata, open, history, graphql, loadingHistory, onOpenTokenModal }: Props) {
  const today = utcDate(Date.now());
  const [until, setUntil] = useState(today);
  const [draft, setDraft] = useState(today);
  const [limit, setLimit] = useState(7);
  const [picked, setPicked] = useState('');
  const [exclude, setExclude] = useState(false);
  const [result, setResult] = useState<PrBacklog | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!graphql) return;
    const controller = new AbortController();
    setResult(null);
    setError('');
    fetchPrBacklog(metadata, until, exclude, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult(data);
    }).catch(err => {
      if (!controller.signal.aborted) setError(err instanceof GitHubApiError && err.status !== 422
        ? err.message : tr('GitHub no pudo completar el recuento de PRs.'));
    });
    return () => controller.abort();
  }, [metadata, graphql, until, exclude, retry]);

  const data = useMemo(() => graphql ? result : history && localPrBacklog(history, Date.parse(metadata.createdAt), open, exclude),
    [graphql, result, history, metadata.createdAt, open, exclude]);

  return (
    <div className="mt-4 space-y-4 text-sm text-zinc-300">
      <div className="rp-toolbar border-y border-zinc-800 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {[7, 14].map(n => (
            <button key={n} type="button" className="rp-control aria-pressed:!border-violet-400/50 aria-pressed:!bg-violet-500/15 aria-pressed:!text-violet-200"
              aria-pressed={limit === n} onClick={() => setLimit(n)}>{n} {tr('días')}</button>
          ))}
          {graphql && <form className="flex flex-wrap items-center gap-2 text-xs" onSubmit={e => { e.preventDefault(); setPicked(''); setUntil(draft); }}>
            <label className="flex items-center gap-2">{tr('Hasta')}
              <input type="date" className="rp-control min-w-0" required value={draft} min={metadata.createdAt.slice(0, 10)} max={today}
                onChange={e => setDraft(e.target.value)} />
            </label>
            {draft !== until && <button className="rp-control" type="submit">{tr('Aplicar')}</button>}
          </form>}
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <label className="inline-flex min-h-8 cursor-pointer items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-violet-400" checked={exclude} onChange={e => setExclude(e.target.checked)} />
            {tr('Excluir lotes de integración')}
          </label>
          <InfoTooltip text={tr('Omite PRs con «Integration batch» o «integration-batch» en el título. Los PRs individuales siguen contando, incluidos los creados por bots.')} />
        </div>
      </div>
      {history?.truncated && !graphql && <p className="text-xs leading-relaxed text-amber-200">
        {tr('Muestra REST desde el')} {label(history.reliableSinceMs)} {tr('a las')} {new Date(history.reliableSinceMs).toISOString().slice(11, 16)} {tr('UTC. Solo se muestran los tramos cubiertos.')}{' '}
        <button type="button" onClick={onOpenTokenModal} className="underline">{tr('Ampliar con token')}</button>
      </p>}
      {error ? <div role="alert" className="space-x-2 text-amber-200">{error} <button type="button" className="rp-control" onClick={() => setRetry(n => n + 1)}>{tr('Reintentar')}</button></div>
        : (graphql ? !data : loadingHistory) ? <p role="status" className="flex h-96 items-center justify-center gap-2"><Loader2 size={16} className="animate-spin" />{tr('Cargando días…')}</p>
        : data ? <PrResults key={data.fetchedAt} data={data} limit={limit} history={graphql ? null : history} metadata={metadata}
            exclude={exclude} picked={picked} setPicked={setPicked} />
        : <p>{tr('No se pudo obtener el histórico de PRs.')} <button className="underline" onClick={onOpenTokenModal}>{tr('Configurar token')}</button></p>}
    </div>
  );
}
