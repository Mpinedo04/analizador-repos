import { ArrowUpRight, Clock3, Loader2, Search, Zap } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchPrDayDetail } from '../../services/githubApi';
import type { PrDay, PrDayDetail, RepoHistoryBundle, RepoIssueEvent } from '../../types/github';
import { analyzeClosures, prClosures, prEvents } from '../../utils/prBacklog';

interface Props {
  fullName: string;
  day: PrDay;
  history: RepoHistoryBundle | null;
  exclude: boolean;
}

const time = (ms: number) => new Date(ms).toISOString().slice(11, 19);

function Evidence({ events, fullName, demo }: { events: RepoIssueEvent[]; fullName: string; demo: boolean }) {
  const stats = useMemo(() => analyzeClosures(events), [events]);
  const { peak, merger, closer, sorted, old, users, bots, batches, infra } = stats;
  const [filter, setFilter] = useState('Todos');
  const groups: Record<string, RepoIssueEvent[]> = {
    'Todos': sorted, 'Sin merge': stats.unmerged, 'Más de 14 días': old, 'Autor bot': bots,
    'Autor usuario': users, 'Lotes': batches, 'Citados en el lote': peak?.referenced ?? [], 'CI y responsables': infra,
  };
  const unknown = sorted.length - bots.length - users.length;

  const link = (event: RepoIssueEvent) => demo ? <span>#{event.number}</span> : (
    <a className="inline-flex items-center gap-0.5 text-violet-300 hover:underline" target="_blank" rel="noopener noreferrer"
      href={`https://github.com/${fullName}/pull/${event.number}`}>#{event.number}<ArrowUpRight size={13} /></a>
  );

  if (!sorted.length) return null;
  return (
    <div className="space-y-3 text-xs leading-relaxed text-zinc-300">
      {peak && <p className="flex items-start gap-2 rounded-lg border border-sky-400/20 bg-sky-400/[0.065] p-3 text-sky-100">
        <Zap size={16} className="mt-0.5 shrink-0 text-sky-300" />
        <span>
          <strong>{peak.count} cierres en menos de 5 minutos</strong> desde las {time(peak.fromMs)} UTC.
          {peak.batch && <> En ese intervalo se integró el lote {link(peak.batch)}{peak.batch.pr?.commits != null && ` (${peak.batch.pr.commits} commits)`}.
            {peak.referenced.length
              ? ` Su descripción menciona ${peak.referenced.length} de los PRs cerrados en ese intervalo.`
              : ' La coincidencia temporal por sí sola no demuestra qué PRs integró.'}</>}
        </span>
      </p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="flex items-center gap-1.5 font-semibold text-zinc-100"><Clock3 size={14} />Antigüedad al cierre</p>
          <p className="mt-1"><strong className="font-mono text-base text-zinc-100">{Math.round(100 * old.length / sorted.length)} %</strong> llevaba más de 14 días abierto ({old.length} de {sorted.length}).</p>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-700"><div className="h-full bg-violet-400" style={{ width: (100 * old.length / sorted.length) + '%' }} /></div>
        </div>
        <div>
          <p className="font-semibold text-zinc-100">Cuentas con más cierres</p>
          {([['Con merge', merger, stats.merged.length], ['Sin merge', closer, stats.unmerged.length]] as const).map(([label, actor, total]) =>
            (merger || closer) && total > 0 && <p key={label} className="mt-1 break-words">
              {label} · {actor ? <>@{actor.login}{actor.bot === true ? ' (bot)' : actor.bot === false ? ' (usuario)' : ''} · {actor.count} de {total}</> : 'sin datos del responsable'}
            </p>
          )}
          {!merger && !closer && <p>GitHub no identificó las cuentas que cerraron los PRs.</p>}
        </div>
      </div>
      <p>Autoría de los PRs cerrados · {users.length} de usuarios y {bots.length} de bots{unknown > 0 && ` · ${unknown} sin identificar`}. {batches.length} con título de lote.</p>
      <details>
        <summary className="font-medium text-violet-300">Ver PRs y filtrar cierres ({sorted.length})</summary>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {Object.entries(groups).map(([key, rows]) => rows.length > 0 && (
            <button type="button" className="rp-control !min-h-8 !px-2 aria-pressed:!border-violet-400/60 aria-pressed:!text-violet-200"
              key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{key} · {rows.length}</button>
          ))}
        </div>
        {infra.length > 0 && <p className="mt-2 text-zinc-400">CI y responsables incluye merges que tocan workflows, acciones o CODEOWNERS entre los cinco primeros archivos. Es una pista de contexto.</p>}
        <ul className="mt-2 max-h-60 divide-y divide-white/10 overflow-y-auto" aria-label="PRs cerrados">
          {groups[filter]?.map(e => (
            <li className="flex flex-wrap items-baseline gap-x-2 py-2" key={e.number}>
              <span className="font-mono text-zinc-400">{time(e.closedAt!)} UTC</span>
              {link(e)}
              <span className="min-w-[45%] flex-1 break-words [overflow-wrap:anywhere]">{e.pr?.title}</span>
              <span className="text-zinc-400">{Math.floor((e.closedAt! - e.createdAt) / 86_400_000)} d · {e.pr?.merged == null ? 'Cierre' : e.pr.merged ? 'Merge' : 'Sin merge'}{e.pr?.actor && ' · @' + e.pr.actor.login}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function PrClosureDetail({ fullName, day, history, exclude }: Props) {
  const [detail, setDetail] = useState<PrDayDetail | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const investigate = async () => {
    const controller = new AbortController();
    request.current = controller;
    setError(false);
    setProgress(0);
    try {
      const result = await fetchPrDayDetail(fullName, day, exclude, controller.signal, setProgress);
      if (!controller.signal.aborted) setDetail(result);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setProgress(null);
    }
  };

  const events = useMemo(() => history ? prClosures(prEvents(history, exclude), day) : detail?.events,
    [history, day, exclude, detail]);

  return (
    <div className="space-y-2 border-t border-white/10 pt-3">
      {detail?.truncated && <p className="text-xs text-amber-200">
        Muestra parcial o distinta al recuento inicial. El detalle se limita a {detail.events.length} PRs de {detail.total} encontrados ahora.
      </p>}
      {events ? <Evidence events={events} fullName={fullName} demo={Boolean(history?.isDemo)} /> :
        <div className="rp-toolbar">
          {progress == null ? (
            <button type="button" className="rp-control !border-violet-400/30 !bg-violet-500/15 !text-violet-200" onClick={investigate}>
              <Search size={15} />{error ? 'Reintentar' : `Investigar ${day.closed} ${day.closed === 1 ? 'cierre' : 'cierres'}`}
            </button>
          ) : <p className="flex items-center gap-2 text-xs" role="status"><Loader2 className="animate-spin" size={14} />Revisando cierres · {progress} de {Math.min(1000, day.closed)}</p>}
          <span className="text-xs text-zinc-400">Antigüedad y responsables · {Math.min(10, Math.ceil(day.closed / 100))} pág. de GitHub{day.closed > 1000 && ' · máximo 1.000 PRs'}{!exclude && ' · 1 consulta extra si hay un lote en el pico'}</span>
          {error && <p role="alert" className="text-xs text-amber-200">No se pudo cargar el detalle. El balance diario sigue disponible.</p>}
        </div>}
    </div>
  );
}
