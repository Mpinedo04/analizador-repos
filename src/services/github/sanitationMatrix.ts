import type { SanitationRepoEntry } from '../../types/github';
import { parseScopeInput } from '../../utils/botMonitor';
import { buildSanitationBucketGrid, resolveSanitationSplitIndex } from '../../utils/botSanitation';
import {
  toGitHubSearchISO, repoShortFromFullName, buildSearchString, runGraphQLSearchCounts,
} from './search';

export interface OwnerRepoNode {
  nameWithOwner?: string;
  name?: string;
  url?: string;
  isArchived?: boolean;
  issues?: { totalCount?: number } | null;
  pullRequests?: { totalCount?: number } | null;
}

interface MatrixRequest {
  token: string;
  parsedScope: ReturnType<typeof parseScopeInput>;
  normalizedSelected: string[];
  hasExplicitRepos: boolean;
  safeFrom: number;
  safeTo: number;
  fromISO: string;
  toISO: string;
  resolvedAuthor: string;
  openIssuesNow: number;
  batchExcQ: string;
  batchIncQ: string;
  botStartMs: number | null;
  bucketSpecs: ReturnType<typeof buildSanitationBucketGrid>['specs'];
  options: {
    signal?: AbortSignal;
    knownRepos?: Array<{ repoFullName: string; repoShortName: string; repoUrl: string }>;
  };
  ownerRepos: Array<OwnerRepoNode | null>;
}

export async function fetchSanitationMatrix({
  token, parsedScope, normalizedSelected, hasExplicitRepos, safeFrom, safeTo, fromISO, toISO,
  resolvedAuthor, batchExcQ, batchIncQ, botStartMs, bucketSpecs, options, openIssuesNow, ownerRepos,
}: MatrixRequest) {
  // ==================== STEP 3: Family Repo Sanitation Matrix (up to 12 top repos) ====================
  interface CandidateRepoInfo {
    repoFullName: string;
    repoShortName: string;
    repoUrl: string;
    knownOpenIssues?: number;
    priorityScore: number;
  }

  const candidateMap = new Map<string, CandidateRepoInfo>();

  if (hasExplicitRepos) {
    normalizedSelected.forEach((fullName, idx) => {
      candidateMap.set(fullName.toLowerCase(), {
        repoFullName: fullName,
        repoShortName: repoShortFromFullName(fullName),
        repoUrl: `https://github.com/${fullName}`,
        priorityScore: 1_000_000 - idx,
      });
    });
  } else {
    if (parsedScope.kind === 'repo' && parsedScope.displayScope) {
      candidateMap.set(parsedScope.displayScope.toLowerCase(), {
        repoFullName: parsedScope.displayScope,
        repoShortName: repoShortFromFullName(parsedScope.displayScope),
        repoUrl: `https://github.com/${parsedScope.displayScope}`,
        knownOpenIssues: openIssuesNow,
        priorityScore: 1_000_000,
      });
    }

    for (const node of ownerRepos) {
      if (!node?.nameWithOwner || node.isArchived) continue;
      const oIssues = Number(node.issues?.totalCount ?? 0);
      const oPrs = Number(node.pullRequests?.totalCount ?? 0);
      candidateMap.set(node.nameWithOwner.toLowerCase(), {
        repoFullName: node.nameWithOwner,
        repoShortName: node.name || repoShortFromFullName(node.nameWithOwner),
        repoUrl: node.url || `https://github.com/${node.nameWithOwner}`,
        knownOpenIssues: oIssues,
        priorityScore: oIssues + oPrs * 1.5,
      });
    }

    for (const known of options.knownRepos ?? []) {
      const k = known.repoFullName.toLowerCase();
      const existing = candidateMap.get(k);
      if (existing) {
        // Boost bot-visited repos slightly so both active and stuck-without-bot repos appear together
        existing.priorityScore += 50;
      } else {
        candidateMap.set(k, {
          repoFullName: known.repoFullName,
          repoShortName: known.repoShortName,
          repoUrl: known.repoUrl,
          priorityScore: 40,
        });
      }
    }
  }

  const selectedRepos = Array.from(candidateMap.values())
    .sort((a, b) => b.priorityScore - a.priorityScore)
    .slice(0, 12);

  // Align phase split boundary strictly to the exact bucket start used by `computeSanitationComparison`
  // so global KPIs and per-repo Matrix rows agree 1:1 (including when soloing a single repo!)
  const { splitIndex: alignedSplitIdx } = resolveSanitationSplitIndex(bucketSpecs, botStartMs);
  const phaseSplitMs =
    alignedSplitIdx >= 1 && alignedSplitIdx < bucketSpecs.length
      ? bucketSpecs[alignedSplitIdx].startMs
      : Math.round((safeFrom + safeTo) / 2);

  const earlyToISO = toGitHubSearchISO(Math.max(safeFrom, phaseSplitMs - 1000));
  const recentFromISO = toGitHubSearchISO(phaseSplitMs);

  const repoQueries: Record<string, string> = {};
  selectedRepos.forEach((repo, idx) => {
    const rq = `repo:${repo.repoFullName}`;
    repoQueries[`r${idx}_op`] = buildSearchString([rq, 'is:pr', 'is:open', batchExcQ]);
    if (repo.knownOpenIssues === undefined) {
      repoQueries[`r${idx}_oi`] = buildSearchString([rq, 'is:issue', 'is:open']);
    }
    if (batchIncQ) {
      repoQueries[`r${idx}_ob`] = buildSearchString([rq, 'is:pr', 'is:open', batchIncQ]);
      repoQueries[`r${idx}_bb`] = buildSearchString([
        rq,
        'is:pr',
        `author:${resolvedAuthor}`,
        batchIncQ,
        `created:${fromISO}..${toISO}`,
      ]);
    }
    // Early phase
    repoQueries[`r${idx}_epc`] = buildSearchString([
      rq,
      'is:pr',
      batchExcQ,
      `created:${fromISO}..${earlyToISO}`,
    ]);
    repoQueries[`r${idx}_epm`] = buildSearchString([
      rq,
      'is:pr',
      'is:merged',
      batchExcQ,
      `merged:${fromISO}..${earlyToISO}`,
    ]);
    repoQueries[`r${idx}_epcl`] = buildSearchString([
      rq,
      'is:pr',
      'is:closed',
      batchExcQ,
      `closed:${fromISO}..${earlyToISO}`,
    ]);
    repoQueries[`r${idx}_eic`] = buildSearchString([
      rq,
      'is:issue',
      `created:${fromISO}..${earlyToISO}`,
    ]);
    repoQueries[`r${idx}_eicl`] = buildSearchString([
      rq,
      'is:issue',
      'is:closed',
      `closed:${fromISO}..${earlyToISO}`,
    ]);
    // Recent phase
    repoQueries[`r${idx}_rpc`] = buildSearchString([
      rq,
      'is:pr',
      batchExcQ,
      `created:${recentFromISO}..${toISO}`,
    ]);
    repoQueries[`r${idx}_rpm`] = buildSearchString([
      rq,
      'is:pr',
      'is:merged',
      batchExcQ,
      `merged:${recentFromISO}..${toISO}`,
    ]);
    repoQueries[`r${idx}_rpcl`] = buildSearchString([
      rq,
      'is:pr',
      'is:closed',
      batchExcQ,
      `closed:${recentFromISO}..${toISO}`,
    ]);
    repoQueries[`r${idx}_ric`] = buildSearchString([
      rq,
      'is:issue',
      `created:${recentFromISO}..${toISO}`,
    ]);
    repoQueries[`r${idx}_ricl`] = buildSearchString([
      rq,
      'is:issue',
      'is:closed',
      `closed:${recentFromISO}..${toISO}`,
    ]);
    // Bot coverage in window
    repoQueries[`r${idx}_bpr`] = buildSearchString([
      rq,
      'is:pr',
      `author:${resolvedAuthor}`,
      batchExcQ,
      `created:${fromISO}..${toISO}`,
    ]);
    repoQueries[`r${idx}_bt`] = buildSearchString([
      rq,
      `commenter:${resolvedAuthor}`,
      `updated:${fromISO}..${toISO}`,
    ]);
  });

  const repoRes = await runGraphQLSearchCounts(token, repoQueries, options.signal);
  const rc = repoRes.counts;

  const repos: SanitationRepoEntry[] = selectedRepos
    .map((repo, idx) => {
      const openPrsReal = rc[`r${idx}_op`] ?? 0;
      const openIssues =
        repo.knownOpenIssues !== undefined ? repo.knownOpenIssues : rc[`r${idx}_oi`] ?? 0;
      const openBatchPrs = batchIncQ ? rc[`r${idx}_ob`] ?? 0 : 0;

      const epm = rc[`r${idx}_epm`] ?? 0;
      const rpm = rc[`r${idx}_rpm`] ?? 0;

      return {
        repoFullName: repo.repoFullName,
        repoShortName: repo.repoShortName,
        repoUrl: repo.repoUrl,
        openPrsReal,
        openIssues,
        openBatchPrs,
        early: {
          prsCreated: rc[`r${idx}_epc`] ?? 0,
          prsMerged: epm,
          prsClosed: Math.max(epm, rc[`r${idx}_epcl`] ?? 0),
          issuesCreated: rc[`r${idx}_eic`] ?? 0,
          issuesClosed: rc[`r${idx}_eicl`] ?? 0,
        },
        recent: {
          prsCreated: rc[`r${idx}_rpc`] ?? 0,
          prsMerged: rpm,
          prsClosed: Math.max(rpm, rc[`r${idx}_rpcl`] ?? 0),
          issuesCreated: rc[`r${idx}_ric`] ?? 0,
          issuesClosed: rc[`r${idx}_ricl`] ?? 0,
        },
        botRealPrs: rc[`r${idx}_bpr`] ?? 0,
        botBatches: batchIncQ ? rc[`r${idx}_bb`] ?? 0 : 0,
        botTriage: rc[`r${idx}_bt`] ?? 0,
      };
    })
    .filter(
      (r) =>
        hasExplicitRepos ||
        r.openPrsReal +
          r.openIssues +
          r.early.prsCreated +
          r.recent.prsCreated +
          r.early.issuesCreated +
          r.recent.issuesCreated +
          r.botRealPrs +
          r.botBatches >
          0
    );
  return { repos, phaseSplitMs, cost: repoRes.cost };
}
