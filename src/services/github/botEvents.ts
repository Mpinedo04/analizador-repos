import { tr } from '../../i18n';
import type { BotActiveWorkItem, BotActivityEvent, BotMonitorReport } from '../../types/github';
import { computeBotRepoSummaries, computeBotTransitions } from '../../utils/botMonitor';
import { repoShortFromFullName } from './search';
import { normalizeGqlLabels, normalizeGqlLinkedIssues } from './botFields';
import type { BotQuery } from './botContext';
import type { BotPage } from './botGraphql';
import type { BotSample } from './botSampling';

export function buildBotActivityReport(context: BotQuery, page: BotPage, sample: BotSample) {
  const { parsedBot, parsedScope, normalizedSelected, hasExplicitRepos, safeFrom, safeTo } = context;
  const {
    data, prsCreatedNodes, prsMergedNodes, prsOpenNodes, issuesCreatedNodes, issuesClosedNodes,
    triageNodes, isHighVolume, authorQualifier, rawMatchCount,
  } = page;
  const { totalCost, stillTruncated, samplingStrategy, exactRepoSummaries, exactTimeline } = sample;

  const events: BotActivityEvent[] = [];
  const seenEventIds = new Set<string>();
  const solvedIssueKeys = new Set<string>();
  const prCodeDiffSeen = new Set<string>();
  let totalAdditions = 0;
  let totalDeletions = 0;

  const pushUniqueEvent = (ev: BotActivityEvent) => {
    if (ev.timestamp < safeFrom || ev.timestamp > safeTo) return;
    if (seenEventIds.has(ev.id)) return;
    seenEventIds.add(ev.id);
    events.push(ev);
  };

  // 1) PRs Created in window
  for (const pr of prsCreatedNodes) {
    const repoFullName = pr.repository?.nameWithOwner;
    if (!repoFullName || typeof pr.number !== 'number' || !pr.createdAt) continue;
    const ts = Date.parse(pr.createdAt);
    if (!Number.isFinite(ts)) continue;

    const linkedIssues = normalizeGqlLinkedIssues(pr);
    const repoKey = `${repoFullName.toLowerCase()}#${pr.number}`;
    if (!prCodeDiffSeen.has(repoKey)) {
      prCodeDiffSeen.add(repoKey);
      totalAdditions += pr.additions ?? 0;
      totalDeletions += pr.deletions ?? 0;
    }

    pushUniqueEvent({
      id: `pr_created:${repoFullName.toLowerCase()}#${pr.number}`,
      kind: 'pr_created',
      timestamp: ts,
      repoFullName,
      repoShortName: pr.repository?.name || repoShortFromFullName(repoFullName),
      repoUrl: pr.repository?.url || `https://github.com/${repoFullName}`,
      number: pr.number,
      title: pr.title || `PR #${pr.number}`,
      url: pr.url || `https://github.com/${repoFullName}/pull/${pr.number}`,
      state: pr.state === 'MERGED' ? 'MERGED' : pr.state === 'CLOSED' ? 'CLOSED' : 'OPEN',
      isDraft: Boolean(pr.isDraft),
      additions: pr.additions,
      deletions: pr.deletions,
      changedFiles: pr.changedFiles,
      labels: normalizeGqlLabels(pr.labels?.nodes),
      linkedIssues: linkedIssues.length > 0 ? linkedIssues : undefined,
    });
  }

  // 2) PRs Merged in window + Issues solved via merged PRs
  for (const pr of prsMergedNodes) {
    const repoFullName = pr.repository?.nameWithOwner;
    if (!repoFullName || typeof pr.number !== 'number' || !pr.mergedAt) continue;
    const mergedTs = Date.parse(pr.mergedAt);
    if (!Number.isFinite(mergedTs)) continue;

    const linkedIssues = normalizeGqlLinkedIssues(pr);
    const repoKey = `${repoFullName.toLowerCase()}#${pr.number}`;
    if (!prCodeDiffSeen.has(repoKey)) {
      prCodeDiffSeen.add(repoKey);
      totalAdditions += pr.additions ?? 0;
      totalDeletions += pr.deletions ?? 0;
    }

    pushUniqueEvent({
      id: `pr_merged:${repoFullName.toLowerCase()}#${pr.number}`,
      kind: 'pr_merged',
      timestamp: mergedTs,
      repoFullName,
      repoShortName: pr.repository?.name || repoShortFromFullName(repoFullName),
      repoUrl: pr.repository?.url || `https://github.com/${repoFullName}`,
      number: pr.number,
      title: pr.title || `PR #${pr.number}`,
      url: pr.url || `https://github.com/${repoFullName}/pull/${pr.number}`,
      state: 'MERGED',
      additions: pr.additions,
      deletions: pr.deletions,
      changedFiles: pr.changedFiles,
      labels: normalizeGqlLabels(pr.labels?.nodes),
      linkedIssues: linkedIssues.length > 0 ? linkedIssues : undefined,
      detail:
        linkedIssues.length > 0
          ? tr('Solucionó {0}', linkedIssues.map((i) => `#${i.number}`).join(', '))
          : undefined,
    });

    // Register every linked issue closed by this merged PR as definitively solved by the bot
    for (const issue of linkedIssues) {
      const issueKey = `${issue.repoFullName.toLowerCase()}#${issue.number}`;
      if (solvedIssueKeys.has(issueKey)) continue;
      solvedIssueKeys.add(issueKey);

      const closedTsRaw = issue.closedAt ? Date.parse(issue.closedAt) : mergedTs;
      const solvedTs =
        Number.isFinite(closedTsRaw) && closedTsRaw >= safeFrom && closedTsRaw <= safeTo
          ? closedTsRaw
          : mergedTs;

      pushUniqueEvent({
        id: `issue_solved:${issueKey}`,
        kind: 'issue_solved',
        timestamp: solvedTs,
        repoFullName: issue.repoFullName,
        repoShortName: repoShortFromFullName(issue.repoFullName),
        repoUrl: `https://github.com/${issue.repoFullName}`,
        number: issue.number,
        title: issue.title,
        url: issue.url,
        state: 'CLOSED',
        labels: [],
        detail: tr('Solucionado al mergear PR #{0}', pr.number),
      });
    }
  }

  // 3) Issues created directly by the bot (e.g. tracking / batch issues)
  for (const issue of issuesCreatedNodes) {
    const repoFullName = issue.repository?.nameWithOwner;
    if (!repoFullName || typeof issue.number !== 'number' || !issue.createdAt) continue;
    const ts = Date.parse(issue.createdAt);
    if (!Number.isFinite(ts)) continue;

    pushUniqueEvent({
      id: `issue_created:${repoFullName.toLowerCase()}#${issue.number}`,
      kind: 'issue_created',
      timestamp: ts,
      repoFullName,
      repoShortName: issue.repository?.name || repoShortFromFullName(repoFullName),
      repoUrl: issue.repository?.url || `https://github.com/${repoFullName}`,
      number: issue.number,
      title: issue.title || `Issue #${issue.number}`,
      url: issue.url || `https://github.com/${repoFullName}/issues/${issue.number}`,
      state: issue.state === 'CLOSED' ? 'CLOSED' : 'OPEN',
      stateReason: issue.stateReason ?? null,
      labels: normalizeGqlLabels(issue.labels?.nodes),
    });
  }

  // 4) Issues directly closed by the bot (verified via ClosedEvent.actor)
  for (const issue of issuesClosedNodes) {
    const repoFullName = issue.repository?.nameWithOwner;
    if (!repoFullName || typeof issue.number !== 'number') continue;
    const issueKey = `${repoFullName.toLowerCase()}#${issue.number}`;
    if (solvedIssueKeys.has(issueKey)) continue;

    const closedEvents = (issue.timelineItems?.nodes ?? []).filter(
      (n): n is { createdAt?: string; actor?: { login?: string | null } | null } => Boolean(n)
    );
    const closedByBot = closedEvents.find((ce) => {
      const login = ce.actor?.login?.toLowerCase();
      return Boolean(login && parsedBot.normalizedLogins.has(login));
    });

    if (!closedByBot) continue;

    const closedTs = Date.parse(closedByBot.createdAt || issue.closedAt || '');
    if (!Number.isFinite(closedTs) || closedTs < safeFrom || closedTs > safeTo) continue;

    solvedIssueKeys.add(issueKey);
    const reasonDetail =
      issue.stateReason === 'NOT_PLANNED'
        ? tr('Cerrado directamente por el bot (duplicado / descartado)')
        : tr('Cerrado directamente por el bot como completado');

    pushUniqueEvent({
      id: `issue_solved:${issueKey}`,
      kind: 'issue_solved',
      timestamp: closedTs,
      repoFullName,
      repoShortName: issue.repository?.name || repoShortFromFullName(repoFullName),
      repoUrl: issue.repository?.url || `https://github.com/${repoFullName}`,
      number: issue.number,
      title: issue.title || `Issue #${issue.number}`,
      url: issue.url || `https://github.com/${repoFullName}/issues/${issue.number}`,
      state: 'CLOSED',
      stateReason: issue.stateReason ?? null,
      labels: normalizeGqlLabels(issue.labels?.nodes),
      detail: reasonDetail,
    });
  }

  // 5) Triage / comments left by the bot strictly inside [safeFrom, safeTo]
  for (const item of triageNodes) {
    const repoFullName = item.repository?.nameWithOwner;
    if (!repoFullName || typeof item.number !== 'number') continue;

    const matchingComments = (item.comments?.nodes ?? []).filter((c) => {
      if (!c || !c.createdAt) return false;
      const login = c.author?.login?.toLowerCase();
      if (!login || !parsedBot.normalizedLogins.has(login)) return false;
      const ts = Date.parse(c.createdAt);
      return Number.isFinite(ts) && ts >= safeFrom && ts <= safeTo;
    });

    if (matchingComments.length === 0) continue;

    // Use latest comment timestamp inside window per item so one chatty thread doesn't spam 6 identical points
    const latestComment = matchingComments[matchingComments.length - 1];
    const ts = Date.parse(latestComment?.createdAt ?? '');
    if (!Number.isFinite(ts)) continue;

    pushUniqueEvent({
      id: `triage:${repoFullName.toLowerCase()}#${item.number}`,
      kind: 'triage_comment',
      timestamp: ts,
      repoFullName,
      repoShortName: item.repository?.name || repoShortFromFullName(repoFullName),
      repoUrl: item.repository?.url || `https://github.com/${repoFullName}`,
      number: item.number,
      title: item.title || `#${item.number}`,
      url:
        item.url ||
        `https://github.com/${repoFullName}/${item.__typename === 'PullRequest' ? 'pull' : 'issues'}/${item.number}`,
      state:
        item.state === 'MERGED' ? 'MERGED' : item.state === 'CLOSED' ? 'CLOSED' : 'OPEN',
      labels: normalizeGqlLabels(item.labels?.nodes),
      detail:
        matchingComments.length > 1
          ? tr('{0} comentarios / acciones de triage en el rango', matchingComments.length)
          : item.__typename === 'PullRequest'
            ? tr('Comentario / revisión automática en PR')
            : tr('Triage / comentario automático en issue'),
    });
  }

  events.sort((a, b) => a.timestamp - b.timestamp);

  // Build currently active OPEN PRs list ("Trabajando ahora mismo")
  const activeOpenPrs: BotActiveWorkItem[] = prsOpenNodes
    .filter((pr) => Boolean(pr.repository?.nameWithOwner && typeof pr.number === 'number'))
    .map((pr) => {
      const repoFullName = pr.repository?.nameWithOwner ?? '';
      return {
        repoFullName,
        repoShortName: pr.repository?.name || repoShortFromFullName(repoFullName),
        number: pr.number ?? 0,
        title: pr.title || `PR #${pr.number}`,
        url: pr.url || `https://github.com/${repoFullName}/pull/${pr.number}`,
        isDraft: Boolean(pr.isDraft),
        createdAt: pr.createdAt ?? new Date().toISOString(),
        updatedAt: pr.updatedAt ?? pr.createdAt ?? new Date().toISOString(),
        additions: pr.additions,
        deletions: pr.deletions,
        changedFiles: pr.changedFiles,
        labels: normalizeGqlLabels(pr.labels?.nodes),
        linkedIssues: normalizeGqlLinkedIssues(pr),
      };
    });

  const { hops } = computeBotTransitions(events);
  const sampledRepoSummaries = computeBotRepoSummaries(events);
  const sampledRepoMap = new Map(
    sampledRepoSummaries.map((r) => [r.repoFullName.toLowerCase(), r])
  );

  // Enrich exact GraphQL per-repo counts with observed timestamps & sampled code diff metrics
  // (keep `totalActions` equal to exact actions + included triage so breakdown columns match ribbon)
  const enrichedExactRepos = exactRepoSummaries?.map((repo) => {
    const sampled = sampledRepoMap.get(repo.repoFullName.toLowerCase());
    const triageActions = sampled?.triageActions ?? repo.triageActions;
    const exactCoreActions =
      repo.prsCreated + repo.prsMerged + repo.issuesSolved + repo.issuesCreated;
    return {
      ...repo,
      triageActions,
      totalActions: exactCoreActions + triageActions,
      additions: sampled?.additions ?? repo.additions,
      deletions: sampled?.deletions ?? repo.deletions,
      firstSeenMs: sampled?.firstSeenMs ?? repo.firstSeenMs,
      lastSeenMs: sampled?.lastSeenMs ?? repo.lastSeenMs,
    };
  });

  const sampledReposVisited = new Set(events.map((e) => e.repoFullName.toLowerCase())).size;
  const reposVisited = enrichedExactRepos
    ? enrichedExactRepos.length
    : sampledReposVisited;
  const prsCreatedInEvs = events.filter((e) => e.kind === 'pr_created');
  const sampledIssuesSolved = events.filter((e) => e.kind === 'issue_solved').length;
  const exactPrsOpenInRange = (
    data as Record<string, { issueCount?: number } | undefined>
  ).prsOpenInRange?.issueCount;

  const report: BotMonitorReport = {
    botHandle: parsedBot.displayHandle,
    resolvedQueryAuthor: authorQualifier,
    scope: parsedScope.displayScope,
    selectedRepos: hasExplicitRepos ? normalizedSelected : undefined,
    fromMs: safeFrom,
    toMs: safeTo,
    fetchedAt: Date.now(),
    source: 'graphql',
    graphqlCost: totalCost,
    isDemo: false,
    truncated: stillTruncated,
    samplingStrategy,
    totals: {
      prsCreated: Math.max(data.prsCreated?.issueCount ?? 0, prsCreatedInEvs.length),
      prsMerged: Math.max(
        data.prsMerged?.issueCount ?? 0,
        events.filter((e) => e.kind === 'pr_merged').length
      ),
      prsOpenInRange:
        typeof exactPrsOpenInRange === 'number'
          ? exactPrsOpenInRange
          : prsCreatedInEvs.filter((e) => e.state === 'OPEN').length,
      issuesSolved: isHighVolume
        ? Math.max(sampledIssuesSolved, data.issuesClosed?.issueCount ?? 0)
        : sampledIssuesSolved,
      issuesCreated: Math.max(
        data.issuesCreated?.issueCount ?? 0,
        events.filter((e) => e.kind === 'issue_created').length
      ),
      triageActions: events.filter((e) => e.kind === 'triage_comment').length,
      reposVisited,
      repoSwitches: hops.length,
      additions: totalAdditions,
      deletions: totalDeletions,
    },
    events,
    activeOpenPrs,
    exactRepoSummaries: enrichedExactRepos,
    exactTimeline,
  };

  return { report, rawMatchCount };
}
