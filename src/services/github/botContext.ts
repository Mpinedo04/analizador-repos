import { tr } from '../../i18n';
import {
  buildExplicitReposQualifier, normalizeSelectedRepos, parseBotHandle, parseScopeInput,
} from '../../utils/botMonitor';
import { getStoredToken } from '../storage';
import { GitHubApiError } from './client';
import { toGitHubSearchISO } from './search';

export interface BotActivityOptions {
  botHandle: string;
  scope?: string;
  selectedRepos?: string[];
  fromMs: number;
  toMs: number;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}

export function prepareBotQuery(options: BotActivityOptions) {
  const parsedBot = parseBotHandle(options.botHandle);
  if (!parsedBot) {
    throw new GitHubApiError(
      tr('Introduce un bot o usuario de GitHub válido (ej. autocraft-bot[bot]).'),
      400,
      'unknown'
    );
  }

  const parsedScope = parseScopeInput(options.scope ?? '');
  const normalizedSelected = normalizeSelectedRepos(options.selectedRepos);
  const hasExplicitRepos = normalizedSelected.length > 0;
  const effectiveScopeQualifier = hasExplicitRepos
    ? buildExplicitReposQualifier(normalizedSelected)
    : parsedScope.qualifier;

  const safeFrom = Math.min(options.fromMs, options.toMs - 60_000);
  const safeTo = Math.max(options.toMs, safeFrom + 60_000);
  const fromISO = toGitHubSearchISO(safeFrom);
  const toISO = toGitHubSearchISO(safeTo);

  const token = getStoredToken();
  const fromMin = Math.floor(safeFrom / 60_000);
  const toMin = Math.floor(safeTo / 60_000);
  const selectedKey = hasExplicitRepos
    ? [...normalizedSelected].map((r) => r.toLowerCase()).sort().join(',')
    : '';
  const cacheKey = `${parsedBot.slug.toLowerCase()}|${parsedScope.displayScope.toLowerCase()}|${selectedKey}|${token ? 'gql' : 'rest'}|${fromMin}|${toMin}`;
  return {
    options, parsedBot, parsedScope, normalizedSelected, hasExplicitRepos,
    effectiveScopeQualifier, safeFrom, safeTo, fromISO, toISO, token, cacheKey,
  };
}

export type BotQuery = ReturnType<typeof prepareBotQuery>;
