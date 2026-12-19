import type { BotMonitorReport } from '../../types/github';
import { getCachedBotReport, setCachedBotReport } from '../storage';
import { type BotActivityOptions, prepareBotQuery } from './botContext';
import { fetchRestBotActivity } from './botRest';
import { queryBotActivity } from './botGraphql';
import { sampleBotActivity } from './botSampling';
import { buildBotActivityReport } from './botEvents';

/**
 * Monitors a GitHub Bot / App / User (e.g. `autocraft-bot[bot]` in `storytold`) across ANY
 * custom `[fromMs, toMs]` date/time window.
 *
 * - With PAT: executes a single batched GraphQL query (1-2 pts, optional page 2) capturing PRs created,
 *   PRs merged, active open PRs, issues created, issues solved (via PR `closingIssuesReferences` + direct
 *   bot closures), and triage comments with exact timestamps.
 * - Without PAT: falls back cleanly to throttled REST `/search/issues` + PR body closing-keyword parsing.
 * - Automatically retries once with alternate `app/<slug>` <-> `<slug>` identity if primary returns 0 items.
 */
export async function fetchBotActivityReport(options: BotActivityOptions): Promise<BotMonitorReport> {
  const context = prepareBotQuery(options);
  const { parsedBot, token, cacheKey } = context;

  if (!options.forceRefresh) {
    const cached = getCachedBotReport(cacheKey);
    if (cached) return { ...cached, fromCache: true };
  }

  // ==================== FAST PATH: GITHUB GRAPHQL ====================
  if (token) {
    const runGraphQLAttempt = async (authorQualifier: string) => {
      const page = await queryBotActivity(context, authorQualifier);
      const sample = await sampleBotActivity(context, page);
      return buildBotActivityReport(context, page, sample);
    };

    const primaryAttempt = await runGraphQLAttempt(parsedBot.primarySearchAuthor);
    if (
      primaryAttempt.rawMatchCount === 0 &&
      parsedBot.fallbackSearchAuthor !== parsedBot.primarySearchAuthor
    ) {
      const fallbackAttempt = await runGraphQLAttempt(parsedBot.fallbackSearchAuthor);
      if (fallbackAttempt.rawMatchCount > 0) {
        setCachedBotReport(cacheKey, fallbackAttempt.report);
        return fallbackAttempt.report;
      }
    }

    setCachedBotReport(cacheKey, primaryAttempt.report);
    return primaryAttempt.report;
  }

  return fetchRestBotActivity(context);
}
