import { tr } from '../../i18n';
import type {
  BotActiveWorkItem, BotActivityEvent, BotActivityLabel, BotMonitorReport,
} from '../../types/github';
import { computeBotTransitions, extractLinkedIssueNumbersFromBody } from '../../utils/botMonitor';
import { setCachedBotReport } from '../storage';
import { searchQueue, githubFetch } from './client';
import { repoShortFromFullName, buildSearchString } from './search';
import type { BotQuery } from './botContext';

export async function fetchRestBotActivity(context: BotQuery): Promise<BotMonitorReport> {
  const { options, parsedBot, parsedScope, normalizedSelected, hasExplicitRepos,
    effectiveScopeQualifier, safeFrom, safeTo, fromISO, toISO, cacheKey } = context;

  // ==================== FALLBACK WITHOUT TOKEN: REST SEARCH ====================
  interface RestSearchItem {
    number: number;
    title: string;
    html_url: string;
    repository_url: string;
    state: 'open' | 'closed';
    draft?: boolean;
    body?: string | null;
    created_at: string;
    updated_at: string;
    closed_at: string | null;
    state_reason?: string | null;
    pull_request?: { merged_at?: string | null; html_url?: string };
    labels?: Array<{ name?: string; color?: string }>;
  }

  interface RestSearchResp {
    total_count: number;
    incomplete_results: boolean;
    items: RestSearchItem[];
  }

  const runRestSearch = (q: string, perPage = 100): Promise<RestSearchResp> =>
    searchQueue.enqueue(
      () =>
        githubFetch<RestSearchResp>(
          `/search/issues?q=${encodeURIComponent(q)}&per_page=${perPage}`,
          'search',
          options.signal
        ),
      options.signal
    );

  const repoFullFromApiUrl = (repositoryUrl: string): string => {
    const marker = '/repos/';
    const idx = repositoryUrl.indexOf(marker);
    return idx >= 0 ? repositoryUrl.slice(idx + marker.length) : repositoryUrl;
  };

  const runRestAttempt = async (
    authorQualifier: string
  ): Promise<{ report: BotMonitorReport; rawMatchCount: number }> => {
    const scopeQ = effectiveScopeQualifier;
    const prsCreatedResp = await runRestSearch(
      buildSearchString([
        scopeQ,
        'is:pr',
        `author:${authorQualifier}`,
        `created:${fromISO}..${toISO}`,
        'sort:created-desc',
      ])
    );
    const prsMergedResp = await runRestSearch(
      buildSearchString([
        scopeQ,
        'is:pr',
        `author:${authorQualifier}`,
        'is:merged',
        `merged:${fromISO}..${toISO}`,
        'sort:updated-desc',
      ])
    );
    const issuesCreatedResp = await runRestSearch(
      buildSearchString([
        scopeQ,
        'is:issue',
        `author:${authorQualifier}`,
        `created:${fromISO}..${toISO}`,
        'sort:created-desc',
      ])
    );
    const issuesClosedResp = await runRestSearch(
      buildSearchString([
        scopeQ,
        'is:issue',
        'is:closed',
        `commenter:${authorQualifier}`,
        `closed:${fromISO}..${toISO}`,
        'sort:updated-desc',
      ])
    );

    const rawMatchCount =
      prsCreatedResp.total_count +
      prsMergedResp.total_count +
      issuesCreatedResp.total_count +
      issuesClosedResp.total_count;

    const events: BotActivityEvent[] = [];
    const seenEventIds = new Set<string>();
    const solvedIssueKeys = new Set<string>();

    const pushUnique = (ev: BotActivityEvent) => {
      if (ev.timestamp < safeFrom || ev.timestamp > safeTo) return;
      if (seenEventIds.has(ev.id)) return;
      seenEventIds.add(ev.id);
      events.push(ev);
    };

    const parseLabels = (raw?: Array<{ name?: string; color?: string }>): BotActivityLabel[] =>
      (raw ?? [])
        .filter((l): l is { name: string; color?: string } => Boolean(l?.name))
        .slice(0, 6)
        .map((l) => ({ name: l.name, color: l.color }));

    for (const item of prsCreatedResp.items) {
      const repoFullName = repoFullFromApiUrl(item.repository_url);
      const ts = Date.parse(item.created_at);
      if (!Number.isFinite(ts)) continue;
      const isMerged = Boolean(item.pull_request?.merged_at);
      const bodyRefs = extractLinkedIssueNumbersFromBody(item.body, repoFullName).map((r) => ({
        number: r.number,
        title: `Issue #${r.number}`,
        url: `https://github.com/${r.repoFullName}/issues/${r.number}`,
        repoFullName: r.repoFullName,
        state: (isMerged ? 'CLOSED' : 'OPEN') as 'OPEN' | 'CLOSED',
      }));

      pushUnique({
        id: `pr_created:${repoFullName.toLowerCase()}#${item.number}`,
        kind: 'pr_created',
        timestamp: ts,
        repoFullName,
        repoShortName: repoShortFromFullName(repoFullName),
        repoUrl: `https://github.com/${repoFullName}`,
        number: item.number,
        title: item.title,
        url: item.html_url,
        state: isMerged ? 'MERGED' : item.state === 'closed' ? 'CLOSED' : 'OPEN',
        isDraft: Boolean(item.draft),
        labels: parseLabels(item.labels),
        linkedIssues: bodyRefs.length > 0 ? bodyRefs : undefined,
      });
    }

    for (const item of prsMergedResp.items) {
      const repoFullName = repoFullFromApiUrl(item.repository_url);
      const mergedAtRaw = item.pull_request?.merged_at || item.closed_at || item.updated_at;
      const ts = Date.parse(mergedAtRaw);
      if (!Number.isFinite(ts)) continue;
      const bodyRefs = extractLinkedIssueNumbersFromBody(item.body, repoFullName).map((r) => ({
        number: r.number,
        title: `Issue #${r.number}`,
        url: `https://github.com/${r.repoFullName}/issues/${r.number}`,
        repoFullName: r.repoFullName,
        state: 'CLOSED' as const,
      }));

      pushUnique({
        id: `pr_merged:${repoFullName.toLowerCase()}#${item.number}`,
        kind: 'pr_merged',
        timestamp: ts,
        repoFullName,
        repoShortName: repoShortFromFullName(repoFullName),
        repoUrl: `https://github.com/${repoFullName}`,
        number: item.number,
        title: item.title,
        url: item.html_url,
        state: 'MERGED',
        labels: parseLabels(item.labels),
        linkedIssues: bodyRefs.length > 0 ? bodyRefs : undefined,
      });

      for (const issueRef of bodyRefs) {
        const key = `${issueRef.repoFullName.toLowerCase()}#${issueRef.number}`;
        if (solvedIssueKeys.has(key)) continue;
        solvedIssueKeys.add(key);
        pushUnique({
          id: `issue_solved:${key}`,
          kind: 'issue_solved',
          timestamp: ts,
          repoFullName: issueRef.repoFullName,
          repoShortName: repoShortFromFullName(issueRef.repoFullName),
          repoUrl: `https://github.com/${issueRef.repoFullName}`,
          number: issueRef.number,
          title: tr('Issue #{0} (enlazado en PR #{1})', issueRef.number, item.number),
          url: issueRef.url,
          state: 'CLOSED',
          labels: [],
          detail: tr('Referenciado con Fixes/Closes en PR #{0}', item.number),
        });
      }
    }

    for (const item of issuesCreatedResp.items) {
      const repoFullName = repoFullFromApiUrl(item.repository_url);
      const ts = Date.parse(item.created_at);
      if (!Number.isFinite(ts)) continue;
      pushUnique({
        id: `issue_created:${repoFullName.toLowerCase()}#${item.number}`,
        kind: 'issue_created',
        timestamp: ts,
        repoFullName,
        repoShortName: repoShortFromFullName(repoFullName),
        repoUrl: `https://github.com/${repoFullName}`,
        number: item.number,
        title: item.title,
        url: item.html_url,
        state: item.state === 'closed' ? 'CLOSED' : 'OPEN',
        stateReason: item.state_reason ?? null,
        labels: parseLabels(item.labels),
      });
    }

    for (const item of issuesClosedResp.items) {
      const repoFullName = repoFullFromApiUrl(item.repository_url);
      const ts = Date.parse(item.closed_at || item.updated_at);
      if (!Number.isFinite(ts)) continue;
      const key = `${repoFullName.toLowerCase()}#${item.number}`;
      if (solvedIssueKeys.has(key)) continue;
      solvedIssueKeys.add(key);

      pushUnique({
        id: `issue_solved:${key}`,
        kind: 'issue_solved',
        timestamp: ts,
        repoFullName,
        repoShortName: repoShortFromFullName(repoFullName),
        repoUrl: `https://github.com/${repoFullName}`,
        number: item.number,
        title: item.title,
        url: item.html_url,
        state: 'CLOSED',
        stateReason: item.state_reason ?? null,
        labels: parseLabels(item.labels),
        detail: tr('Issue cerrado con participación directa del bot'),
      });
    }

    events.sort((a, b) => a.timestamp - b.timestamp);

    const activeOpenPrs: BotActiveWorkItem[] = prsCreatedResp.items
      .filter((item) => item.state === 'open')
      .map((item) => {
        const repoFullName = repoFullFromApiUrl(item.repository_url);
        return {
          repoFullName,
          repoShortName: repoShortFromFullName(repoFullName),
          number: item.number,
          title: item.title,
          url: item.html_url,
          isDraft: Boolean(item.draft),
          createdAt: item.created_at,
          updatedAt: item.updated_at,
          labels: parseLabels(item.labels),
          linkedIssues: extractLinkedIssueNumbersFromBody(item.body, repoFullName).map((r) => ({
            number: r.number,
            title: `Issue #${r.number}`,
            url: `https://github.com/${r.repoFullName}/issues/${r.number}`,
            repoFullName: r.repoFullName,
            state: 'OPEN' as const,
          })),
        };
      });

    const { hops } = computeBotTransitions(events);
    const reposVisited = new Set(events.map((e) => e.repoFullName.toLowerCase())).size;
    const prsCreatedInEvs = events.filter((e) => e.kind === 'pr_created');

    const restTruncated = [prsCreatedResp, prsMergedResp, issuesCreatedResp, issuesClosedResp]
      .some(result => result.incomplete_results || result.total_count > result.items.length);

    const report: BotMonitorReport = {
      botHandle: parsedBot.displayHandle,
      resolvedQueryAuthor: authorQualifier,
      scope: parsedScope.displayScope,
      selectedRepos: hasExplicitRepos ? normalizedSelected : undefined,
      fromMs: safeFrom,
      toMs: safeTo,
      fetchedAt: Date.now(),
      source: 'rest',
      graphqlCost: 0,
      isDemo: false,
      truncated: restTruncated,
      samplingStrategy: restTruncated ? 'recent_only' : 'complete',
      totals: {
        prsCreated: prsCreatedResp.total_count,
        prsMerged: prsMergedResp.total_count,
        prsOpenInRange: prsCreatedInEvs.filter((e) => e.state === 'OPEN').length,
        issuesSolved: restTruncated
          ? Math.max(events.filter((e) => e.kind === 'issue_solved').length, issuesClosedResp.total_count)
          : events.filter((e) => e.kind === 'issue_solved').length,
        issuesCreated: issuesCreatedResp.total_count,
        triageActions: 0,
        reposVisited,
        repoSwitches: hops.length,
        additions: 0,
        deletions: 0,
      },
      events,
      activeOpenPrs,
    };

    return { report, rawMatchCount };
  };

  const primaryRest = await runRestAttempt(parsedBot.primarySearchAuthor);
  if (
    primaryRest.rawMatchCount === 0 &&
    parsedBot.fallbackSearchAuthor !== parsedBot.primarySearchAuthor
  ) {
    const fallbackRest = await runRestAttempt(parsedBot.fallbackSearchAuthor);
    if (fallbackRest.rawMatchCount > 0) {
      setCachedBotReport(cacheKey, fallbackRest.report);
      return fallbackRest.report;
    }
  }

  setCachedBotReport(cacheKey, primaryRest.report);
  return primaryRest.report;
}
