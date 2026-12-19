import { tr, locale } from '../../i18n';
import type {
  AggregatedHistoryBucket, AttentionTimelinePoint, MotionFramePoint, MotionRangeKey,
  PortfolioAttentionTimeline, PortfolioMotionBundle, RepoAnalysis, RepoMotionTrajectory,
  TimeRangeKey,
} from '../../types/github';
import { buildTimelineFromAggregatedBuckets } from '../../utils/historyBuilder';
import {
  getCachedAttentionTimeline, getCachedMotionBundle, getStoredToken, setCachedAttentionTimeline,
  setCachedMotionBundle,
} from '../storage';
import { API_BASE, GitHubApiError } from './client';
import { toGitHubISORange } from './search';

/**
 * Fetches a 6-week weekly closure stream across up to 6 repositories in 1–2 compact
 * GitHub GraphQL requests (~1–2 pts out of 5,000/h) to visualize how developer attention
 * migrated across an organization's family of apps over time.
 */
export async function fetchPortfolioAttentionTimelineGraphQL(
  repos: Array<{ fullName: string; shortName: string }>,
  options: { weeks?: number; signal?: AbortSignal } = {}
): Promise<PortfolioAttentionTimeline> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(tr('El flujo temporal multi-repo requiere un GitHub Token.'), 401, 'unknown');
  }

  const targetRepos = repos.slice(0, 6);
  const weeks = Math.min(8, Math.max(4, options.weeks ?? 6));
  const cacheSignature = targetRepos
    .map((r) => r.fullName.toLowerCase())
    .join('|');
  const cachedTimeline = getCachedAttentionTimeline(cacheSignature, weeks);
  if (cachedTimeline) {
    return cachedTimeline;
  }

  const now = Date.now();
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

  const weekWindows: Array<{ startMs: number; endMs: number; label: string; fullRange: string }> = [];
  const fmtDay = (ms: number) =>
    new Date(ms).toLocaleDateString(locale, { day: '2-digit', month: 'short' });

  for (let w = weeks - 1; w >= 0; w -= 1) {
    const endMs = now - w * WEEK_MS;
    const rawStart = endMs - WEEK_MS;
    const startMs = w === weeks - 1 ? rawStart : rawStart + 1000;
    weekWindows.push({
      startMs,
      endMs,
      label: w === 0 ? tr('Esta sem.') : fmtDay(endMs),
      fullRange: `${fmtDay(startMs)} – ${fmtDay(endMs)}`,
    });
  }

  // Up to 6 repos × 6 weeks = 36 search aliases -> split cleanly into 2 parallel GraphQL calls (<= 18 aliases each)
  const mid = Math.ceil(weekWindows.length / 2);

  const runChunk = async (
    chunk: typeof weekWindows,
    weekOffset: number
  ): Promise<{ countsByWeek: Record<number, Record<string, number>>; cost: number }> => {
    const aliases: string[] = [];
    chunk.forEach((win, localW) => {
      const wIdx = weekOffset + localW;
      const span = toGitHubISORange(win.startMs, win.endMs);
      targetRepos.forEach((repo, rIdx) => {
        const safeFull = repo.fullName.replace(/"/g, '');
        aliases.push(
          `w${wIdx}_r${rIdx}: search(query: "repo:${safeFull} is:closed closed:${span}", type: ISSUE, first: 1) { issueCount }`
        );
      });
    });

    const query = `query {\n  rateLimit { cost remaining limit }\n  ${aliases.join('\n  ')}\n}`;
    const response = await fetch(`${API_BASE}/graphql`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query }),
      signal: options.signal,
    });

    if (!response.ok) {
      throw new GitHubApiError(
        tr('Error en GitHub GraphQL (HTTP {0}).', response.status),
        response.status,
        response.status === 403 || response.status === 429 ? 'rate_limit' : 'unknown'
      );
    }

    const payload = (await response.json()) as {
      data?: Record<string, { issueCount?: number; cost?: number }>;
      errors?: Array<{ message?: string }>;
    };

    if (payload.errors?.length) {
      throw new GitHubApiError(
        payload.errors[0]?.message ?? tr('Error consultando flujo multi-repo en GraphQL.'),
        422,
        'unknown'
      );
    }

    const data = payload.data ?? {};
    const cost = Number(data.rateLimit?.cost ?? 1);
    const countsByWeek: Record<number, Record<string, number>> = {};

    chunk.forEach((_, localW) => {
      const wIdx = weekOffset + localW;
      const weekMap: Record<string, number> = {};
      targetRepos.forEach((repo, rIdx) => {
        weekMap[repo.shortName] = Number(data[`w${wIdx}_r${rIdx}`]?.issueCount ?? 0);
      });
      countsByWeek[wIdx] = weekMap;
    });

    return { countsByWeek, cost };
  };

  const [first, second] = await Promise.all([
    runChunk(weekWindows.slice(0, mid), 0),
    weekWindows.length > mid
      ? runChunk(weekWindows.slice(mid), mid)
      : Promise.resolve({ countsByWeek: {}, cost: 0 }),
  ]);

  const mergedCounts: Record<number, Record<string, number>> = {
    ...first.countsByWeek,
    ...second.countsByWeek,
  };

  const points: AttentionTimelinePoint[] = weekWindows.map((win, wIdx) => {
    const counts = mergedCounts[wIdx] ?? {};
    const totalClosed = Object.values(counts).reduce((acc, v) => acc + v, 0);
    const shares: Record<string, number> = {};
    targetRepos.forEach((repo) => {
      const c = counts[repo.shortName] ?? 0;
      shares[repo.shortName] =
        totalClosed > 0 ? Math.round((c / totalClosed) * 1000) / 10 : 0;
    });
    return {
      startMs: win.startMs,
      endMs: win.endMs,
      label: win.label,
      fullRange: win.fullRange,
      totalClosed,
      counts,
      shares,
    };
  });

  const result: PortfolioAttentionTimeline = {
    repos: targetRepos.map((r) => r.shortName),
    points,
    graphqlCost: first.cost + second.cost,
    fetchedAt: now,
    isDemo: false,
  };
  setCachedAttentionTimeline(cacheSignature, weeks, result);
  return result;
}

/**
 * Fetches 6-frame 2D motion trajectories `(X = closedInBucket, Y = healthScore)` across
 * up to 10 selected repositories via compact batched GitHub GraphQL queries (~1 pt per chunk
 * of 24 aliases, 0 REST Search calls, cached 15 min in localStorage).
 */
export async function fetchPortfolioMotionGraphQL(
  entries: Array<{ analysis: RepoAnalysis; color: string }>,
  range: MotionRangeKey,
  options: { signal?: AbortSignal } = {}
): Promise<PortfolioMotionBundle> {
  const token = getStoredToken();
  if (!token) {
    throw new GitHubApiError(tr('La animación histórica multi-repo requiere un GitHub Token.'), 401, 'unknown');
  }

  const valid = entries
    .filter((e) => e.analysis.metadata && e.analysis.metrics && e.analysis.health)
    .slice(0, 10);

  if (valid.length === 0) {
    return {
      range,
      fetchedAt: Date.now(),
      frameLabels: [],
      frameFullDates: [],
      trajectories: [],
      graphqlCost: 0,
      isDemo: false,
    };
  }

  const signature = valid
    .map((e) => e.analysis.fullName.toLowerCase())
    .sort()
    .join('|');

  const cached = getCachedMotionBundle(signature, range);
  if (cached) {
    // Re-apply current color mapping so colors always match the parent panel
    const colorByFull = new Map(
      valid.map((e) => [e.analysis.fullName.toLowerCase(), e.color])
    );
    return {
      ...cached,
      trajectories: cached.trajectories.map((t) => ({
        ...t,
        color: colorByFull.get(t.fullName.toLowerCase()) ?? t.color,
      })),
    };
  }

  const now = Date.now();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const FRAME_COUNT = 6;

  // Earliest start across the selected repos (Infinity seed so young <30d repos aren't forced back to 30d)
  const rawEarliestMs = valid.reduce((min, e) => {
    const ms = new Date(e.analysis.metadata!.createdAt).getTime();
    return Number.isFinite(ms) ? Math.min(min, ms) : min;
  }, Infinity);
  const earliestRepoCreatedMs = Number.isFinite(rawEarliestMs)
    ? rawEarliestMs
    : now - 30 * DAY_MS;

  let startMs: number;
  switch (range) {
    case '7d':
      startMs = Math.max(earliestRepoCreatedMs, now - 7 * DAY_MS);
      break;
    case '30d':
      startMs = Math.max(earliestRepoCreatedMs, now - 30 * DAY_MS);
      break;
    case '90d':
      startMs = Math.max(earliestRepoCreatedMs, now - 90 * DAY_MS);
      break;
    case 'all':
      startMs = Math.min(earliestRepoCreatedMs, now - 7 * DAY_MS);
      break;
  }

  const spanMs = Math.max(DAY_MS, now - startMs);
  const windows: Array<{ startMs: number; endMs: number }> = [];
  for (let i = 0; i < FRAME_COUNT; i += 1) {
    const rawStart = Math.round(startMs + (spanMs * i) / FRAME_COUNT);
    const end =
      i === FRAME_COUNT - 1 ? now : Math.round(startMs + (spanMs * (i + 1)) / FRAME_COUNT);
    windows.push({
      startMs: i === 0 ? rawStart : Math.min(end, rawStart + 1000),
      endMs: end,
    });
  }

  // Build flat list of (repoIdx, frameIdx) tasks and send in chunks of 6 tasks (24 aliases each)
  interface QueryTask {
    repoIdx: number;
    frameIdx: number;
    fullName: string;
    span: string;
  }
  const tasks: QueryTask[] = [];
  valid.forEach((entry, repoIdx) => {
    const safeFull = entry.analysis.fullName.replace(/"/g, '');
    windows.forEach((w, frameIdx) => {
      tasks.push({
        repoIdx,
        frameIdx,
        fullName: safeFull,
        span: toGitHubISORange(w.startMs, w.endMs),
      });
    });
  });

  const TASKS_PER_CALL = 6; // 6 * 4 = 24 aliases per GraphQL request
  const chunks: QueryTask[][] = [];
  for (let i = 0; i < tasks.length; i += TASKS_PER_CALL) {
    chunks.push(tasks.slice(i, i + TASKS_PER_CALL));
  }

  const bucketMatrix: AggregatedHistoryBucket[][] = valid.map(() =>
    windows.map((w) => ({
      startMs: w.startMs,
      endMs: w.endMs,
      created: 0,
      closed: 0,
      prsCreated: 0,
      prsClosed: 0,
    }))
  );

  let totalCost = 0;

  // Execute up to 3 chunks concurrently to stay fast and avoid secondary rate limits
  const CONCURRENCY = 3;
  for (let c = 0; c < chunks.length; c += CONCURRENCY) {
    const batchChunks = chunks.slice(c, c + CONCURRENCY);
    await Promise.all(
      batchChunks.map(async (chunk) => {
        const aliases = chunk.map((t, idx) =>
          [
            `t${idx}_c: search(query: "repo:${t.fullName} created:${t.span}", type: ISSUE, first: 1) { issueCount }`,
            `t${idx}_x: search(query: "repo:${t.fullName} is:closed closed:${t.span}", type: ISSUE, first: 1) { issueCount }`,
            `t${idx}_pc: search(query: "repo:${t.fullName} is:pr created:${t.span}", type: ISSUE, first: 1) { issueCount }`,
            `t${idx}_px: search(query: "repo:${t.fullName} is:pr is:closed closed:${t.span}", type: ISSUE, first: 1) { issueCount }`,
          ].join('\n')
        );

        const query = `query {\n  rateLimit { cost }\n  ${aliases.join('\n  ')}\n}`;
        const response = await fetch(`${API_BASE}/graphql`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ query }),
          signal: options.signal,
        });

        if (!response.ok) {
          throw new GitHubApiError(
            tr('Error en GitHub GraphQL (HTTP {0}).', response.status),
            response.status,
            response.status === 403 || response.status === 429 ? 'rate_limit' : 'unknown'
          );
        }

        const payload = (await response.json()) as {
          data?: Record<string, { issueCount?: number; cost?: number }>;
          errors?: Array<{ message?: string }>;
        };
        if (payload.errors?.length) {
          throw new GitHubApiError(
            payload.errors[0]?.message ?? tr('Error al cargar trayectorias GraphQL.'),
            422,
            'unknown'
          );
        }

        const data = payload.data ?? {};
        totalCost += Number(data.rateLimit?.cost ?? 1);

        chunk.forEach((t, idx) => {
          const created = Number(data[`t${idx}_c`]?.issueCount ?? 0);
          const closed = Number(data[`t${idx}_x`]?.issueCount ?? 0);
          const prsCreated = Math.min(created, Number(data[`t${idx}_pc`]?.issueCount ?? 0));
          const prsClosed = Math.min(closed, Number(data[`t${idx}_px`]?.issueCount ?? 0));
          bucketMatrix[t.repoIdx][t.frameIdx] = {
            startMs: windows[t.frameIdx].startMs,
            endMs: windows[t.frameIdx].endMs,
            created,
            closed,
            prsCreated,
            prsClosed,
          };
        });
      })
    );
  }

  const mappedRange: TimeRangeKey =
    range === '7d' ? '7d' : range === '30d' ? '30d' : 'all';

  const trajectories: RepoMotionTrajectory[] = valid.map((entry, idx) => {
    const meta = entry.analysis.metadata!;
    const met = entry.analysis.metrics!;
    const repoCreatedMs = new Date(meta.createdAt).getTime();
    const timelinePoints = buildTimelineFromAggregatedBuckets({
      metadata: meta,
      metrics: met,
      bundle: {
        fullName: meta.fullName,
        range: mappedRange,
        scaleStarsByAge: range === 'all',
        fetchedAt: now,
        buckets: bucketMatrix[idx],
        graphqlCost: 0,
      },
      now,
    });

    const frames: MotionFramePoint[] = timelinePoints.map((pt, fIdx) => {
      const win = windows[fIdx];
      const bucketDays = win
        ? Math.max(0.05, (win.endMs - win.startMs) / DAY_MS)
        : Math.max(1, spanMs / FRAME_COUNT / DAY_MS);
      const isPreCreation =
        Number.isFinite(repoCreatedMs) && win ? win.endMs < repoCreatedMs : false;
      return {
        timestamp: pt.timestamp,
        label: pt.label,
        fullDateLabel: pt.fullDateLabel,
        closedInBucket: pt.closedInBucket,
        createdInBucket: pt.createdInBucket,
        bucketDays,
        isPreCreation,
        score: pt.globalScore,
        openTotal: pt.openPrs + pt.openIssues,
      };
    });

    const firstActiveFrame = frames.find((f) => !f.isPreCreation) ?? frames[0];
    const scoreDelta =
      frames.length >= 2 && firstActiveFrame
        ? frames[frames.length - 1].score - firstActiveFrame.score
        : 0;

    return {
      fullName: meta.fullName,
      shortName: meta.name,
      color: entry.color,
      frames,
      scoreDelta,
    };
  });

  const firstFrames = trajectories[0]?.frames ?? [];
  const bundle: PortfolioMotionBundle = {
    range,
    fetchedAt: now,
    frameLabels: firstFrames.map((f) => f.label),
    frameFullDates: firstFrames.map((f) => f.fullDateLabel),
    trajectories,
    graphqlCost: totalCost,
    isDemo: false,
  };

  setCachedMotionBundle(signature, bundle);
  return bundle;
}
