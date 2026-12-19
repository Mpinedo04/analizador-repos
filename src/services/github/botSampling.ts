import type { BotExactRepoSummary, BotExactTimeBucket, BotExactTimeline } from '../../types/github';
import { buildBotBucketGrid } from '../../utils/botMonitor';
import { API_BASE } from './client';
import {
  toGitHubSearchISO, repoShortFromFullName, buildSearchString, runGraphQLSearchCounts,
} from './search';
import {
  type GraphQLBotPrNode, type GraphQLBotIssueNode, type GraphQLSearchConnection,
  BOT_PR_FIELDS_FRAGMENT, BOT_ISSUE_FIELDS_FRAGMENT, BOT_CLOSED_ISSUE_FIELDS_FRAGMENT,
} from './botFields';
import type { BotQuery } from './botContext';
import type { BotPage } from './botGraphql';

// Large queries use stratified samples for events and exact counts for the timeline.
export async function sampleBotActivity(context: BotQuery, page: BotPage) {
  const { options, parsedScope, normalizedSelected, hasExplicitRepos, safeFrom, safeTo, fromISO, toISO, token } = context;
  const {
    data, prsCreatedNodes, prsMergedNodes, prsOpenNodes, issuesCreatedNodes, issuesClosedNodes,
    triageNodes, isHighVolume, authorQualifier, scopeQ,
  } = page;
  let totalCost = page.totalCost;
  const stillTruncated = isHighVolume || Boolean(data.triageActivity?.pageInfo?.hasNextPage);
  let samplingStrategy: 'complete' | 'stratified' | 'recent_only' = 'complete';
  let exactRepoSummaries: BotExactRepoSummary[] | undefined;
  let exactTimeline: BotExactTimeline | undefined;

  // HIGH-VOLUME PATH (e.g. autocraft-bot creating 500–1,100+ PRs/day):
  // Instead of truncating to the newest 100 items (which leaves earlier days falsely empty),
  // fetch exact GraphQL `issueCount` per time bucket + exact per-repo matrix + stratified
  // event samples distributed across EVERY active bucket in [safeFrom, safeTo].
  if (isHighVolume) {
    samplingStrategy = 'stratified';
    const { specs: bucketSpecs, granularityLabel } = buildBotBucketGrid(safeFrom, safeTo);

    // Phase A: Exact per-bucket kind totals across the entire window
    const bucketCountQueries: Record<string, string> = {};
    bucketSpecs.forEach((b, i) => {
      const bFrom = toGitHubSearchISO(b.startMs);
      const bTo = toGitHubSearchISO(b.endMs);
      bucketCountQueries[`bc_${i}`] = buildSearchString([
        scopeQ,
        'is:pr',
        `author:${authorQualifier}`,
        `created:${bFrom}..${bTo}`,
      ]);
      bucketCountQueries[`bm_${i}`] = buildSearchString([
        scopeQ,
        'is:pr',
        `author:${authorQualifier}`,
        'is:merged',
        `merged:${bFrom}..${bTo}`,
      ]);
      bucketCountQueries[`bi_${i}`] = buildSearchString([
        scopeQ,
        'is:issue',
        `author:${authorQualifier}`,
        `created:${bFrom}..${bTo}`,
      ]);
      bucketCountQueries[`bs_${i}`] = buildSearchString([
        scopeQ,
        'is:issue',
        'is:closed',
        `commenter:${authorQualifier}`,
        `closed:${bFrom}..${bTo}`,
      ]);
    });

    const bucketCountsRes = await runGraphQLSearchCounts(
      token,
      bucketCountQueries,
      options.signal
    );
    totalCost += bucketCountsRes.cost;
    const bCounts = bucketCountsRes.counts;

    const activeBucketIndices = bucketSpecs
      .map((_, i) => i)
      .filter(
        (i) =>
          (bCounts[`bc_${i}`] ?? 0) +
            (bCounts[`bm_${i}`] ?? 0) +
            (bCounts[`bi_${i}`] ?? 0) +
            (bCounts[`bs_${i}`] ?? 0) >
          0
      );

    // Phase B: Stratified event sampling across EVERY active bucket (covers the full date range evenly!)
    const BUCKETS_PER_SAMPLE_REQ = 3;
    const sampleChunks: number[][] = [];
    for (let i = 0; i < activeBucketIndices.length; i += BUCKETS_PER_SAMPLE_REQ) {
      sampleChunks.push(activeBucketIndices.slice(i, i + BUCKETS_PER_SAMPLE_REQ));
    }

    const stratifiedPrsCreated: GraphQLBotPrNode[] = [];
    const stratifiedPrsMerged: GraphQLBotPrNode[] = [];
    const stratifiedIssuesCreated: GraphQLBotIssueNode[] = [];
    const stratifiedIssuesClosed: GraphQLBotIssueNode[] = [];

    await Promise.all(
      sampleChunks.map(async (chunkIndices) => {
        const varDecls: string[] = [];
        const vars: Record<string, string> = {};
        const aliases: string[] = [];

        for (const bIdx of chunkIndices) {
          const b = bucketSpecs[bIdx];
          const bFrom = toGitHubSearchISO(b.startMs);
          const bTo = toGitHubSearchISO(b.endMs);

          if ((bCounts[`bc_${bIdx}`] ?? 0) > 0) {
            varDecls.push(`$pc_${bIdx}: String!`);
            vars[`pc_${bIdx}`] = buildSearchString([
              scopeQ,
              'is:pr',
              `author:${authorQualifier}`,
              `created:${bFrom}..${bTo}`,
              'sort:created-desc',
            ]);
            aliases.push(
              `pc_${bIdx}: search(query: $pc_${bIdx}, type: ISSUE, first: 8) { nodes { ${BOT_PR_FIELDS_FRAGMENT} } }`
            );
          }
          if ((bCounts[`bm_${bIdx}`] ?? 0) > 0) {
            varDecls.push(`$pm_${bIdx}: String!`);
            vars[`pm_${bIdx}`] = buildSearchString([
              scopeQ,
              'is:pr',
              `author:${authorQualifier}`,
              'is:merged',
              `merged:${bFrom}..${bTo}`,
              'sort:updated-desc',
            ]);
            aliases.push(
              `pm_${bIdx}: search(query: $pm_${bIdx}, type: ISSUE, first: 6) { nodes { ${BOT_PR_FIELDS_FRAGMENT} } }`
            );
          }
          if ((bCounts[`bi_${bIdx}`] ?? 0) > 0) {
            varDecls.push(`$ic_${bIdx}: String!`);
            vars[`ic_${bIdx}`] = buildSearchString([
              scopeQ,
              'is:issue',
              `author:${authorQualifier}`,
              `created:${bFrom}..${bTo}`,
              'sort:created-desc',
            ]);
            aliases.push(
              `ic_${bIdx}: search(query: $ic_${bIdx}, type: ISSUE, first: 3) { nodes { ${BOT_ISSUE_FIELDS_FRAGMENT} } }`
            );
          }
          if ((bCounts[`bs_${bIdx}`] ?? 0) > 0) {
            varDecls.push(`$is_${bIdx}: String!`);
            vars[`is_${bIdx}`] = buildSearchString([
              scopeQ,
              'is:issue',
              'is:closed',
              `commenter:${authorQualifier}`,
              `closed:${bFrom}..${bTo}`,
              'sort:updated-desc',
            ]);
            aliases.push(
              `is_${bIdx}: search(query: $is_${bIdx}, type: ISSUE, first: 4) { nodes { ${BOT_CLOSED_ISSUE_FIELDS_FRAGMENT} } }`
            );
          }
        }

        if (aliases.length === 0) return;

        const sQuery = `query(${varDecls.join(', ')}) { rateLimit { cost } ${aliases.join('\n')} }`;
        try {
          const sResp = await fetch(`${API_BASE}/graphql`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ query: sQuery, variables: vars }),
            signal: options.signal,
          });
          if (!sResp.ok) return;
          const sJson = (await sResp.json()) as {
            data?: Record<string, GraphQLSearchConnection<unknown> & { cost?: number }>;
          };
          const sd = sJson.data ?? {};
          totalCost += Number(sd.rateLimit?.cost ?? 1);

          for (const bIdx of chunkIndices) {
            const pcNodes = (sd[`pc_${bIdx}`]?.nodes ?? []) as Array<GraphQLBotPrNode | null>;
            for (const n of pcNodes) {
              if (n && typeof n.number === 'number') stratifiedPrsCreated.push(n);
            }
            const pmNodes = (sd[`pm_${bIdx}`]?.nodes ?? []) as Array<GraphQLBotPrNode | null>;
            for (const n of pmNodes) {
              if (n && typeof n.number === 'number') stratifiedPrsMerged.push(n);
            }
            const icNodes = (sd[`ic_${bIdx}`]?.nodes ?? []) as Array<GraphQLBotIssueNode | null>;
            for (const n of icNodes) {
              if (n && typeof n.number === 'number') stratifiedIssuesCreated.push(n);
            }
            const isNodes = (sd[`is_${bIdx}`]?.nodes ?? []) as Array<GraphQLBotIssueNode | null>;
            for (const n of isNodes) {
              if (n && typeof n.number === 'number') stratifiedIssuesClosed.push(n);
            }
          }
        } catch (err) {
          if ((err as Error)?.name === 'AbortError') throw err;
        }
      })
    );

    // Replace recent-only arrays with balanced stratified samples (plus keep initial top items for latest freshness!)
    const dedupByRepoNum = <
      T extends { number?: number; repository?: { nameWithOwner?: string } | null },
    >(
      list: T[]
    ): T[] => {
      const seen = new Set<string>();
      const out: T[] = [];
      for (const item of list) {
        const k = `${(item.repository?.nameWithOwner ?? '').toLowerCase()}#${item.number ?? 0}`;
        if (!seen.has(k)) {
          seen.add(k);
          out.push(item);
        }
      }
      return out;
    };

    // Prioritize evenly balanced per-bucket nodes first, and blend in top recent items without drowning earlier days
    const mergedPrsCreated = dedupByRepoNum([
      ...stratifiedPrsCreated,
      ...prsCreatedNodes.slice(0, 12),
    ]);
    const mergedPrsMerged = dedupByRepoNum([
      ...stratifiedPrsMerged,
      ...prsMergedNodes.slice(0, 10),
    ]);
    const mergedIssuesCreated = dedupByRepoNum([
      ...stratifiedIssuesCreated,
      ...issuesCreatedNodes.slice(0, 8),
    ]);
    const mergedIssuesClosed = dedupByRepoNum([
      ...stratifiedIssuesClosed,
      ...issuesClosedNodes.slice(0, 8),
    ]);

    prsCreatedNodes.length = 0;
    prsCreatedNodes.push(...mergedPrsCreated);
    prsMergedNodes.length = 0;
    prsMergedNodes.push(...mergedPrsMerged);
    issuesCreatedNodes.length = 0;
    issuesCreatedNodes.push(...mergedIssuesCreated);
    issuesClosedNodes.length = 0;
    issuesClosedNodes.push(...mergedIssuesClosed);

    // Phase C: Discover all candidate repos (org active repos + all repos seen across every bucket)
    const candidateRepoMap = new Map<
      string,
      { repoFullName: string; repoShortName: string; repoUrl: string }
    >();
    const registerCandidate = (
      full?: string | null,
      short?: string | null,
      url?: string | null
    ) => {
      if (!full) return;
      const k = full.toLowerCase();
      if (candidateRepoMap.has(k)) return;
      candidateRepoMap.set(k, {
        repoFullName: full,
        repoShortName: short || repoShortFromFullName(full),
        repoUrl: url || `https://github.com/${full}`,
      });
    };

    if (hasExplicitRepos) {
      for (const explicitRepo of normalizedSelected) {
        registerCandidate(explicitRepo);
      }
    } else {
      if (parsedScope.kind === 'repo' && parsedScope.displayScope) {
        registerCandidate(parsedScope.displayScope);
      }
      for (const r of data.ownerRepos?.repositories?.nodes ?? []) {
        if (r?.nameWithOwner) registerCandidate(r.nameWithOwner, r.name, r.url);
      }
    }
    for (const pr of [...prsCreatedNodes, ...prsMergedNodes, ...prsOpenNodes]) {
      registerCandidate(
        pr.repository?.nameWithOwner,
        pr.repository?.name,
        pr.repository?.url
      );
    }
    for (const iss of [...issuesCreatedNodes, ...issuesClosedNodes, ...triageNodes]) {
      registerCandidate(
        iss.repository?.nameWithOwner,
        iss.repository?.name,
        iss.repository?.url
      );
    }

    const candidates = Array.from(candidateRepoMap.values()).slice(0, 24);

    // Exact full-window counts per candidate repo (eliminates sampling bias in top ribbon & breakdown table!)
    const repoTotalQueries: Record<string, string> = {};
    candidates.forEach((cand, idx) => {
      const rq = `repo:${cand.repoFullName}`;
      repoTotalQueries[`r${idx}_pc`] = buildSearchString([
        rq,
        'is:pr',
        `author:${authorQualifier}`,
        `created:${fromISO}..${toISO}`,
      ]);
      repoTotalQueries[`r${idx}_pm`] = buildSearchString([
        rq,
        'is:pr',
        `author:${authorQualifier}`,
        'is:merged',
        `merged:${fromISO}..${toISO}`,
      ]);
      repoTotalQueries[`r${idx}_ic`] = buildSearchString([
        rq,
        'is:issue',
        `author:${authorQualifier}`,
        `created:${fromISO}..${toISO}`,
      ]);
      repoTotalQueries[`r${idx}_is`] = buildSearchString([
        rq,
        'is:issue',
        'is:closed',
        `commenter:${authorQualifier}`,
        `closed:${fromISO}..${toISO}`,
      ]);
    });

    const repoTotalsRes = await runGraphQLSearchCounts(
      token,
      repoTotalQueries,
      options.signal
    );
    totalCost += repoTotalsRes.cost;
    const rCounts = repoTotalsRes.counts;

    const exactReposRaw: BotExactRepoSummary[] = [];
    candidates.forEach((cand, idx) => {
      const pc = rCounts[`r${idx}_pc`] ?? 0;
      const pm = rCounts[`r${idx}_pm`] ?? 0;
      const ic = rCounts[`r${idx}_ic`] ?? 0;
      const isClosed = rCounts[`r${idx}_is`] ?? 0;
      const total = pc + pm + ic + isClosed;
      if (total <= 0) return;
      exactReposRaw.push({
        repoFullName: cand.repoFullName,
        repoShortName: cand.repoShortName,
        repoUrl: cand.repoUrl,
        prsCreated: pc,
        prsMerged: pm,
        issuesSolved: isClosed,
        issuesCreated: ic,
        triageActions: 0,
        totalActions: total,
        additions: 0,
        deletions: 0,
        firstSeenMs: safeFrom,
        lastSeenMs: safeTo,
      });
    });

    exactReposRaw.sort((a, b) => b.totalActions - a.totalActions);

    // Phase D: Exact Per-Repo × Per-Bucket created matrix for the TRUE top 8 repos
    const topRepoEntries = exactReposRaw.slice(0, 8);
    const topRepoShorts = topRepoEntries.map((r) => r.repoShortName);

    const cellCounts: Record<string, number> = {};
    if (topRepoEntries.length === 1 && parsedScope.kind === 'repo') {
      activeBucketIndices.forEach((bIdx) => {
        cellCounts[`c_0_${bIdx}`] = (bCounts[`bc_${bIdx}`] ?? 0) + (bCounts[`bi_${bIdx}`] ?? 0);
      });
    } else if (topRepoEntries.length > 0 && activeBucketIndices.length > 0) {
      const matrixQueries: Record<string, string> = {};
      topRepoEntries.forEach((repo, rIdx) => {
        for (const bIdx of activeBucketIndices) {
          const b = bucketSpecs[bIdx];
          matrixQueries[`c_${rIdx}_${bIdx}`] = buildSearchString([
            `repo:${repo.repoFullName}`,
            `author:${authorQualifier}`,
            `created:${toGitHubSearchISO(b.startMs)}..${toGitHubSearchISO(b.endMs)}`,
          ]);
        }
      });
      const matrixRes = await runGraphQLSearchCounts(token, matrixQueries, options.signal);
      totalCost += matrixRes.cost;
      Object.assign(cellCounts, matrixRes.counts);
    }

    let hasAnyOthers = false;
    const exactBuckets: BotExactTimeBucket[] = bucketSpecs.map((b, bIdx) => {
      const pc = bCounts[`bc_${bIdx}`] ?? 0;
      const pm = bCounts[`bm_${bIdx}`] ?? 0;
      const ic = bCounts[`bi_${bIdx}`] ?? 0;
      const isClosed = bCounts[`bs_${bIdx}`] ?? 0;
      const exactCreatedTotal = pc + ic;

      const repoCounts: Record<string, number> = {};
      let topSum = 0;
      topRepoEntries.forEach((repo, rIdx) => {
        const val = cellCounts[`c_${rIdx}_${bIdx}`] ?? 0;
        repoCounts[repo.repoShortName] = val;
        topSum += val;
      });

      const residual = Math.max(0, exactCreatedTotal - topSum);
      if (residual > 0 || exactReposRaw.length > topRepoEntries.length) {
        repoCounts['Otros'] = residual;
        if (residual > 0) hasAnyOthers = true;
      }

      return {
        startMs: b.startMs,
        endMs: b.endMs,
        label: b.label,
        fullRange: b.fullRange,
        exactCreatedTotal,
        repoCounts,
        byKind: {
          pr_created: pc,
          pr_merged: pm,
          issue_solved: isClosed,
          issue_created: ic,
          triage_comment: 0,
        },
      };
    });

    if (exactReposRaw.length > 0) {
      exactRepoSummaries = exactReposRaw;
    }
    exactTimeline = {
      granularityLabel,
      topRepos: topRepoShorts,
      hasOthers: hasAnyOthers,
      buckets: exactBuckets,
    };
  }
  return { totalCost, stillTruncated, samplingStrategy, exactRepoSummaries, exactTimeline };
}

export type BotSample = Awaited<ReturnType<typeof sampleBotActivity>>;
