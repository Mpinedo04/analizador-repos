import type { BotBacklogSanitationReport, PortfolioDevelopersBundle, PortfolioMotionBundle } from '../types/github';
import { matchesBatchPattern } from './botSanitation';
import { parseBotHandle } from './botMonitor';

export const DAY = 86_400_000;
export type ActorKind = 'human' | 'bot' | 'unknown';
export type RadarGroup = 'human' | 'bot' | 'all';
export type ImpactGroup = 'target' | 'community' | 'global';
type Account = { login?: string | null; __typename?: string; type?: string } | null;
export function actorKind(account?: Account): ActorKind {
  if (!account?.login) return 'unknown';
  const type = account.__typename ?? account.type;
  if (type === 'Bot' || /\[bot\]$/i.test(account.login)) return 'bot';
  return type === 'User' ? 'human' : 'unknown';
}

// GitHub can leave GitActor.user empty on app-authored commits.
export function commitAccount(account?: Account, email?: string | null): Account {
  if (account?.login) return account;
  const match = email?.match(/^(?:\d+\+)?([a-z0-9._-]+\[bot\])@users\.noreply\.github\.com$/i);
  return match ? { login: match[1], type: 'Bot' } : null;
}

export interface ActivityNode {
  __typename: 'PullRequest' | 'Issue';
  number: number;
  createdAt: string;
  closedAt?: string | null;
  mergedAt?: string | null;
  stateReason?: string | null;
  title?: string;
  author?: Account;
  mergedBy?: Account;
  timelineItems?: { nodes: Array<{
    createdAt: string;
    actor: Account;
    closer?: { __typename: string; author?: Account; title?: string; mergedAt?: string | null } | null;
  } | null> };
}

export interface ActivityItem {
  created: number;
  closed: number | null;
  merged: number | null;
  pr: boolean;
  author: Account;
  actor: ActorKind;
  credit: Account;
  resolved: boolean;
}

export function readActivity(node: ActivityNode, pattern: string): ActivityItem | null {
  const pr = node.__typename === 'PullRequest';
  if (pr && matchesBatchPattern(node.title ?? '', pattern)) return null;
  const closed = node.closedAt ? Date.parse(node.closedAt) : null;
  const merged = node.mergedAt ? Date.parse(node.mergedAt) : null;
  const last = node.timelineItems?.nodes[0];
  const event = last && closed && Math.abs(Date.parse(last.createdAt) - closed) <= 5000 ? last : null;
  const actor = merged ? node.mergedBy : event?.actor;
  const closer = event?.closer;
  // A merge train is infrastructure, not evidence that the bot authored the fix.
  const credit = pr ? node.author : closer?.__typename === 'PullRequest'
    ? closer.mergedAt && !matchesBatchPattern(closer.title ?? '', pattern) ? closer.author : null
    : event?.actor;
  return {
    created: Date.parse(node.createdAt), closed, merged, pr,
    author: node.author ?? null, actor: actorKind(actor), credit: credit ?? null,
    resolved: pr ? !!merged : !!closed && node.stateReason !== 'NOT_PLANNED' && node.stateReason !== 'DUPLICATE',
  };
}

export interface ActivityRepo {
  name: string;
  items: ActivityItem[];
  partial: boolean;
}
export interface ActivityReport {
  repos: ActivityRepo[];
  from: number;
  to: number;
  cost: number;
}

export function countClosures(repo: ActivityRepo, from: number, to: number) {
  const counts = { human: 0, bot: 0, unknown: 0 };
  for (const item of repo.items) {
    if (item.closed != null && item.closed >= from && item.closed <= to) counts[item.actor]++;
  }
  return counts;
}

export function filterCommits(bundle: PortfolioDevelopersBundle, group: RadarGroup) {
  if (group === 'all') return bundle;
  return { ...bundle, repos: bundle.repos.map(repo => {
    const contributors = repo.contributors.filter(c => c.kind === group);
    const total = contributors.reduce((n, c) => n + c.commits, 0);
    return { ...repo, sampledCommits: total, totalCommitsInRange: total,
      contributors: contributors.map(c => ({ ...c, percentage: total ? Math.round(1000 * c.commits / total) / 10 : 0 })) };
  }) };
}

export function filterMotion(bundle: PortfolioMotionBundle, data: ActivityReport, group: Exclude<RadarGroup, 'all'>) {
  return { ...bundle, trajectories: bundle.trajectories.map(t => {
    const repo = data.repos.find(r => r.name === t.fullName)!;
    return { ...t, frames: t.frames.map((f, i) => {
      const start = i ? t.frames[i - 1].timestamp + 1 : f.timestamp - (f.bucketDays ?? 0) * DAY;
      return { ...f, closedInBucket: countClosures(repo, start, f.timestamp)[group] };
    }) };
  }) };
}

type Credit = ActorKind | 'target';
const empty = () => ({
  created: 0, pending: 0, proposed: 0, accepted: 0, merged: 0, issues: 0, duration: 0,
  resolved: 0, net: 0, human: 0, bot: 0, unknown: 0, target: 0,
});
export function computeImpact(data: ActivityReport, handle: string, group: ImpactGroup,
  buckets: { startMs: number; endMs: number; label: string }[]) {
  const target = parseBotHandle(handle);
  const isApp = /^app\//i.test(handle) || /\[bot\]$/i.test(handle);
  function classify(account: Account): Credit {
    if (account?.login && target?.normalizedLogins.has(account.login.toLowerCase()) &&
      (isApp ? actorKind(account) === 'bot' : actorKind(account) === 'human')) return 'target';
    return actorKind(account);
  }
  const include = (kind: Credit) => group === 'global' || (group === 'target' ? kind === 'target' : kind === 'human' || kind === 'bot');
  const inside = (ms: number) => ms >= data.from && ms <= data.to;
  const total = empty();
  const series = buckets.map(b => ({ ...b, target: 0, community: 0, unknown: 0 }));
  const rows = data.repos.map(repo => {
    const row = empty();
    for (const item of repo.items) {
      if (inside(item.created) && include(classify(item.author))) {
        row.created++;
        if (item.closed === null || item.closed > data.to) row.pending++;
        if (item.pr) {
          row.proposed++;
          if (item.merged && item.merged <= data.to) row.accepted++;
        }
      }
      if (!item.closed || !inside(item.closed) || !item.resolved) continue;
      const kind = classify(item.credit);
      row[kind]++;
      const closed = item.closed;
      const bucket = series.find((b, i) => closed >= b.startMs && closed < (series[i + 1]?.startMs ?? data.to + 1));
      if (bucket) bucket[kind === 'human' || kind === 'bot' ? 'community' : kind]++;
      if (!include(kind)) continue;
      row.resolved++;
      if (item.pr) {
        row.merged++;
        row.duration += Math.max(0, item.merged! - item.created);
      } else row.issues++;
    }
    row.net = row.created - row.resolved;
    for (const key of Object.keys(row) as (keyof typeof row)[]) total[key] += row[key];
    return { ...row, name: repo.name, partial: repo.partial };
  });
  return { rows, total, series, resolutions: total.human + total.bot + total.target + total.unknown };
}

export function demoRadar(entries: { fullName: string; closed30d: number }[], to: number): ActivityReport {
  const from = to - 42 * DAY;
  const repos = entries.map(({ fullName: name, closed30d }, idx) => {
    const items = Array.from({ length: Math.floor(closed30d * 1.4) }, (_, i): ActivityItem => {
      const closed = to - Math.floor((i + 0.5) * 30 * DAY / closed30d);
      const actor = i % 23 === 8 ? 'unknown' : (i * 3) % 10 <= (idx * 3 + 2) % 8 ? 'bot' : 'human';
      return { actor, closed, created: closed - DAY, pr: true, merged: closed, resolved: true, credit: null, author: null };
    });
    return { name, items, partial: false };
  });
  return { repos, from, to, cost: 0 };
}

export function demoImpact(report: BotBacklogSanitationReport): ActivityReport {
  const repos = report.repos.map((repo, idx) => {
    const items: ActivityItem[] = [];
    const active = (repo.perBucket ?? []).filter(b => report.botStartMs != null && b.startMs >= report.botStartMs);
    const proposals = active.reduce((n, b) => n + b.prsCreated, 0);
    const share = proposals ? Math.min(1, repo.botRealPrs / proposals) : 0;
    let proposed = 0;
    for (const bucket of repo.perBucket ?? []) {
      const { startMs, endMs } = bucket;
      const withBot = active.includes(bucket) && (repo.botRealPrs > 0 || repo.botTriage > 0);
      for (const pr of [true, false]) {
        const created = pr ? bucket.prsCreated : bucket.issuesCreated;
        const closed = pr ? bucket.prsClosed : bucket.issuesClosed;
        const merged = pr ? bucket.prsMerged : 0;
        const paired = Math.min(Math.floor(created * 0.7), closed);
        for (let i = 0; i < created + closed - paired; i++) {
          const openedHere = i < created;
          const closeIndex = i < paired ? i : i < created ? -1 : i - created + paired;
          const done = closeIndex >= 0;
          const seed = items.length * 7 + idx;
          const byTarget = withBot && openedHere && (pr
            ? Math.round((proposed + 1) * share) > Math.round(proposed * share)
            : seed % 9 === 1);
          if (pr && withBot && openedHere) proposed++;
          const author = byTarget ? { login: report.botHandle, type: 'Bot' }
            : seed % 7 === 0 ? { login: 'deps[bot]', type: 'Bot' } : { login: 'dev', type: 'User' };
          const at = done ? endMs : null;
          const mergedAt = done && closeIndex < merged ? at : null;
          const credit = pr ? author : seed % 17 === 0 ? null : seed % 4 === 1 && withBot
            ? { login: report.botHandle, type: 'Bot' } : author;
          items.push({ pr, author, credit, created: openedHere ? startMs : report.fromMs - DAY,
            closed: at, merged: mergedAt, resolved: pr ? !!mergedAt : done, actor: actorKind(credit) });
        }
      }
    }
    return { items, name: repo.repoFullName, partial: false };
  });
  return { from: report.fromMs, to: report.toMs, repos, cost: 0 };
}
