import { tr } from '../i18n';
import type { PrBacklog, PrDay, RepoHistoryBundle, RepoIssueEvent } from '../types/github';

const DAY = 86_400_000;
const FIVE_MINUTES = 300_000;

export function utcDate(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function isIntegrationBatch(title: string) {
  return /\bintegration[\s-]+batch\b/i.test(title);
}

// ioai lists pending and excluded items separately. Do not mix them into the batch.
export function batchReferences(body: string, fullName: string) {
  const section = body.split(/^#{1,6}\s+In the branch\b[^\n]*$/im)[1];
  const content = section == null ? body : section.split(/^#{1,6}\s/m)[0];
  const refs = new Set<number>();
  const pattern = /(?:^|[^\w./-])(?:([\w.-]+\/[\w.-]+))?#(\d+)\b|https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\b/gi;
  for (const match of content.matchAll(pattern)) {
    const repo = match[1] ?? match[3] ?? fullName;
    if (repo.toLowerCase() === fullName.toLowerCase()) refs.add(Number(match[2] ?? match[4]));
  }
  return [...refs];
}

// Inclusive seconds, like GitHub search. Keep a week of context before the 14 visible days.
export function prWindows(until: string, now: number, since: number) {
  const end = Date.parse(until + 'T00:00:00Z');
  const days: Pick<PrDay, 'startMs' | 'endMs' | 'partial'>[] = [];
  for (let i = 20; i >= 0; i--) {
    const midnight = end - i * DAY;
    const startMs = Math.max(midnight, since);
    const endMs = Math.min(midnight + DAY - 1, now);
    if (startMs > endMs) continue;
    days.push({ startMs, endMs, partial: startMs > midnight || endMs < midnight + DAY - 1000 });
  }
  return days;
}

export function prEvents(history: RepoHistoryBundle, excludeBatches: boolean) {
  return history.events.filter(e => e.isPr && !(excludeBatches && isIntegrationBatch(e.pr?.title ?? '')));
}

export function prClosures(events: RepoIssueEvent[], day: Pick<PrDay, 'startMs' | 'endMs'>) {
  return events.filter(e => e.isPr && e.closedAt != null && e.closedAt >= day.startMs && e.closedAt <= day.endMs);
}

export function localPrBacklog(
  history: RepoHistoryBundle, createdAt: number, open: number | null, excludeBatches: boolean
): PrBacklog {
  // A page cut can omit records sharing its last second.
  const floor = history.truncated ? history.reliableSinceMs + 1000 : 0;
  const windows = prWindows(utcDate(history.fetchedAt), history.fetchedAt, Math.max(createdAt, floor));
  const events = prEvents(history, excludeBatches);
  const days = windows.map(w => {
    const created = events.filter(e => e.createdAt >= w.startMs && e.createdAt <= w.endMs).length;
    const closed = prClosures(events, w);
    const merged = closed.some(e => e.pr?.merged == null) ? null : closed.filter(e => e.pr?.merged).length;
    return { ...w, created, closed: closed.length, merged };
  });
  const openBatches = history.events.filter(e => e.isPr && !e.closedAt && isIntegrationBatch(e.pr?.title ?? '')).length;
  const openAtEnd = excludeBatches && open != null ? (history.truncated ? null : open - openBatches) : open;
  return { fetchedAt: history.fetchedAt, days, openAtEnd };
}

export function signed(value: number) {
  return value > 0 ? '+' + value : String(value).replace('-', '−');
}

export function daySignals(day: PrDay, previous: PrDay[]) {
  const signals: string[] = [];
  const week = previous.slice(-7);
  const complete = week.length === 7 && week.every(d => !d.partial);
  const last = week.at(-1);
  if (complete) {
    const avg = week.reduce((n, d) => n + d.created, 0) / 7;
    const weekend = [0, 6].includes(new Date(day.startMs).getUTCDay());
    if (!day.partial && avg >= 5 && day.created <= avg / 2) {
      signals.push(tr('Pocas entradas') + (weekend ? tr(' en fin de semana') : '') + tr(' · media previa de ') + Math.round(avg) + tr(' al día'));
    } else if (day.created >= Math.max(10, avg * 2)) {
      signals.push(tr('Pico de entradas · media previa de ') + Math.round(avg) + tr(' al día'));
    }
    const avgClosed = week.reduce((n, d) => n + d.closed, 0) / 7;
    if (day.closed >= Math.max(10, avgClosed * 2)) {
      signals.push(tr('Pico de cierres · media previa de ') + Math.round(avgClosed) + tr(' al día'));
    }
  }
  if (day.merged != null && last && !last.partial && last.merged != null) {
    const now = day.closed - day.merged;
    const before = last.closed - last.merged;
    if (now >= Math.max(5, before * 3) && now >= day.closed * 0.1) {
      signals.push(tr('Repunte sin merge · ') + now + tr(' frente a ') + before + tr(' el día anterior'));
    }
  }
  return signals;
}

export function prTimeline(bundle: PrBacklog, limit: number) {
  let open = bundle.openAtEnd;
  const points = bundle.days.map((day, i) => ({
    ...day,
    date: utcDate(day.startMs),
    net: day.created - day.closed,
    unmerged: day.merged == null ? null : day.closed - day.merged,
    unknown: day.merged == null ? day.closed : 0,
    signals: daySignals(day, bundle.days.slice(0, i)),
    open: null as number | null,
  })).slice(-limit);
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    if (open == null || open < 0) break;
    point.open = open;
    open -= point.net;
  }
  return points;
}

export type PrPoint = ReturnType<typeof prTimeline>[number];

export function isOld(e: RepoIssueEvent) {
  return e.closedAt != null && e.closedAt - e.createdAt > 14 * DAY;
}

function leadingActor(events: RepoIssueEvent[]) {
  const actors = new Map<string, { login: string; bot: boolean | null; count: number }>();
  for (const e of events) {
    const actor = e.pr?.actor;
    if (!actor) continue;
    const key = actor.login.toLowerCase();
    const prev = actors.get(key);
    actors.set(key, { ...actor, count: (prev?.count ?? 0) + 1 });
  }
  return [...actors.values()].sort((a, b) => b.count - a.count)[0] ?? null;
}

export function analyzeClosures(events: RepoIssueEvent[]) {
  const sorted = events.filter(e => e.isPr && e.closedAt != null).sort((a, b) => a.closedAt! - b.closedAt!);
  let start = 0;
  let peakStart = 0;
  let count = 0;
  for (let end = 0; end < sorted.length; end++) {
    while (sorted[end].closedAt! - sorted[start].closedAt! >= FIVE_MINUTES) start++;
    if (end - start + 1 > count) {
      count = end - start + 1;
      peakStart = start;
    }
  }
  const peak = sorted.slice(peakStart, peakStart + count);
  // A nearby batch is context, never a count of PRs integrated by it.
  const batch = peak.filter(e => e.pr?.merged && isIntegrationBatch(e.pr.title))
    .sort((a, b) => (b.pr?.commits ?? 0) - (a.pr?.commits ?? 0))[0];
  const refs = new Set(batch?.pr?.batchRefs);
  const referenced = peak.filter(e => e !== batch && e.number != null && refs.has(e.number));
  const merged = sorted.filter(e => e.pr?.merged);
  const unmerged = sorted.filter(e => e.pr?.merged === false);
  return {
    sorted, merged, unmerged,
    peak: count >= 10 ? { count, fromMs: peak[0].closedAt!, batch, referenced } : null,
    old: sorted.filter(isOld),
    batches: sorted.filter(e => isIntegrationBatch(e.pr?.title ?? '')),
    bots: sorted.filter(e => e.pr?.authorBot),
    users: sorted.filter(e => e.pr?.authorBot === false),
    infra: merged.filter(e => e.pr?.infra),
    merger: leadingActor(merged),
    closer: leadingActor(unmerged),
  };
}
