import { tr, locale } from '../../i18n';
import {
  CheckCircle2,
  CircleDot,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  MessageSquare,
  Search,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { BotActionKind, BotActivityEvent } from '../../types/github';
import {
  BOT_ACTION_META,
  type BotRepoSummary,
  formatEventDateTime,
} from '../../utils/botMonitor';
import { formatRelativeDate } from '../../utils/format';

interface BotWorkLogProps {
  events: BotActivityEvent[];
  repoSummaries: BotRepoSummary[];
  samplingStrategy?: 'complete' | 'stratified' | 'recent_only';
  hoveredRepoFullName: string | null;
  onHoverRepo: (repoFullName: string | null) => void;
}

type LogFilterKind = 'all' | BotActionKind | 'open_only';

function ActionIcon({ kind }: { kind: BotActionKind }) {
  if (kind === 'pr_created') return <GitPullRequest className="h-3.5 w-3.5" />;
  if (kind === 'pr_merged') return <GitMerge className="h-3.5 w-3.5" />;
  if (kind === 'issue_solved') return <CheckCircle2 className="h-3.5 w-3.5" />;
  if (kind === 'issue_created') return <CircleDot className="h-3.5 w-3.5" />;
  return <MessageSquare className="h-3.5 w-3.5" />;
}

export function BotWorkLog({
  events,
  repoSummaries,
  samplingStrategy,
  hoveredRepoFullName,
  onHoverRepo,
}: BotWorkLogProps) {
  const [filterKind, setFilterKind] = useState<LogFilterKind>('all');
  const [searchText, setSearchText] = useState('');
  const [limit, setLimit] = useState(40);

  const colorByRepo = useMemo(
    () => new Map(repoSummaries.map((r) => [r.repoFullName.toLowerCase(), r.color])),
    [repoSummaries]
  );

  // Deduplicated open tickets (newest event per repo#number) for "En curso (abiertos)"
  const openUniqueEvents = useMemo(() => {
    const seen = new Set<string>();
    const out: BotActivityEvent[] = [];
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i];
      if (ev.state !== 'OPEN') continue;
      const ticketKey = `${ev.repoFullName.toLowerCase()}#${ev.number}`;
      if (seen.has(ticketKey)) continue;
      seen.add(ticketKey);
      out.push(ev);
    }
    return out;
  }, [events]);

  // Newest first for reading "what is the bot working on"
  const filteredEvents = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const baseList =
      filterKind === 'open_only'
        ? openUniqueEvents
        : [...events].reverse().filter((ev) => filterKind === 'all' || ev.kind === filterKind);
    return baseList.filter((ev) => {
      if (!q) return true;
      return (
        ev.title.toLowerCase().includes(q) ||
        ev.repoFullName.toLowerCase().includes(q) ||
        `#${ev.number}`.includes(q) ||
        ev.labels.some((l) => l.name.toLowerCase().includes(q)) ||
        (ev.detail ?? '').toLowerCase().includes(q)
      );
    });
  }, [events, openUniqueEvents, filterKind, searchText]);

  const visibleEvents = filteredEvents.slice(0, limit);

  const filterOptions: Array<{ key: LogFilterKind; label: string; count: number }> = useMemo(() => {
    return [
      { key: 'all', label: tr('Todo'), count: events.length },
      {
        key: 'open_only',
        label: tr('En curso (abiertos)'),
        count: openUniqueEvents.length,
      },
      {
        key: 'pr_created',
        label: tr('PRs creados'),
        count: events.filter((e) => e.kind === 'pr_created').length,
      },
      {
        key: 'pr_merged',
        label: tr('PRs mergeados'),
        count: events.filter((e) => e.kind === 'pr_merged').length,
      },
      {
        key: 'issue_solved',
        label: tr('Issues solucionados'),
        count: events.filter((e) => e.kind === 'issue_solved').length,
      },
      {
        key: 'issue_created',
        label: tr('Issues creados'),
        count: events.filter((e) => e.kind === 'issue_created').length,
      },
      {
        key: 'triage_comment',
        label: 'Triage',
        count: events.filter((e) => e.kind === 'triage_comment').length,
      },
    ];
  }, [locale, events, openUniqueEvents.length]);

  return (
    <div className="mt-4 space-y-3">
      {samplingStrategy === 'stratified' && (
        <div className="rounded-lg border border-indigo-500/25 bg-indigo-500/[0.06] px-3 py-2 text-[11px] text-indigo-200">
          {tr('Ventana de alto volumen: este registro muestra la')} <strong>{tr('muestra estratificada (')}{events.length} {tr('eventos representativos)')}</strong> {tr('de todo el rango. Los totales exactos están en los KPIs y la cinta superior.')}
        </div>
      )}
      {/* Filter Pills + Search */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {filterOptions.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => {
                setFilterKind(opt.key);
                setLimit(40);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                filterKind === opt.key
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
              }`}
            >
              <span>{opt.label}</span>
              <span className="font-mono text-[10px] opacity-75">{opt.count}</span>
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder={tr('Filtrar por título, #num, etiqueta...')}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-3 text-xs text-zinc-200 placeholder-zinc-500 focus:border-indigo-500/50 focus:outline-none"
          />
        </div>
      </div>

      {/* Chronological Event Cards */}
      {visibleEvents.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/50 px-5 py-10 text-center text-xs text-zinc-500">
          {tr('Ninguna acción coincide con los filtros actuales.')}
        </div>
      ) : (
        <div className="space-y-2">
          {visibleEvents.map((ev) => {
            const meta = BOT_ACTION_META[ev.kind];
            const repoColor = colorByRepo.get(ev.repoFullName.toLowerCase()) ?? '#818cf8';
            const isHovered =
              hoveredRepoFullName?.toLowerCase() === ev.repoFullName.toLowerCase();

            return (
              <article
                key={ev.id}
                onMouseEnter={() => onHoverRepo(ev.repoFullName)}
                onMouseLeave={() => onHoverRepo(null)}
                style={{
                  borderColor: isHovered ? repoColor : undefined,
                }}
                className="rounded-xl border border-zinc-800/85 bg-zinc-950/65 px-4 py-3 transition-colors hover:bg-zinc-900/60"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}
                    >
                      <ActionIcon kind={ev.kind} />
                      {meta.label}
                    </span>

                    <span className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/90 px-2 py-0.5 font-mono text-[11px] text-zinc-200">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: repoColor }}
                      />
                      {ev.repoShortName}
                    </span>

                    <span className="font-mono text-[11px] text-zinc-500">#{ev.number}</span>

                    {ev.isDraft && (
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                        Draft
                      </span>
                    )}

                    {ev.state === 'OPEN' && ev.kind === 'pr_created' && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                        {tr('Abierto')}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-zinc-500">
                    <span>{formatEventDateTime(ev.timestamp)}</span>
                    <span className="hidden text-zinc-600 sm:inline">
                      ({formatRelativeDate(new Date(ev.timestamp).toISOString())})
                    </span>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <a
                    href={ev.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-100 transition-colors hover:text-indigo-300 sm:text-[13px]"
                  >
                    <span>{ev.title}</span>
                    <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                  </a>

                  {typeof ev.additions === 'number' && typeof ev.deletions === 'number' && (
                    <span className="font-mono text-[11px] tabular-nums">
                      <span className="text-emerald-400">+{ev.additions}</span>{' '}
                      <span className="text-rose-400">-{ev.deletions}</span>
                      {typeof ev.changedFiles === 'number' && (
                        <span className="ml-1.5 text-zinc-500">({ev.changedFiles} {tr('arch.)')}</span>
                      )}
                    </span>
                  )}
                </div>

                {(ev.detail || ev.labels.length > 0 || (ev.linkedIssues && ev.linkedIssues.length > 0)) && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    {ev.detail && <span className="text-zinc-400">{ev.detail}</span>}

                    {ev.linkedIssues &&
                      ev.linkedIssues.map((iss) => (
                        <a
                          key={`${ev.id}-iss-${iss.number}`}
                          href={iss.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] text-cyan-200 transition-colors hover:bg-cyan-500/20"
                        >
                          <CheckCircle2 className="h-2.5 w-2.5" />
                          {tr('Soluciona #')}{iss.number}
                        </a>
                      ))}

                    {ev.labels.slice(0, 4).map((lbl) => (
                      <span
                        key={`${ev.id}-lbl-${lbl.name}`}
                        className="rounded-md border border-zinc-800 bg-zinc-900/90 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300"
                      >
                        {lbl.name}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {filteredEvents.length > visibleEvents.length && (
        <div className="pt-1 text-center">
          <button
            type="button"
            onClick={() => setLimit((prev) => prev + 40)}
            className="rounded-lg border border-zinc-800 bg-zinc-900/80 px-4 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-white"
          >
            {tr('Mostrar más (')}{filteredEvents.length - visibleEvents.length} {tr('restantes)')}
          </button>
        </div>
      )}
    </div>
  );
}
