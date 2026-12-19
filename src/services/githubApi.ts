// Public entry point. Internal modules import their dependencies directly.
export {
  GitHubApiError, getRateLimitState, subscribeRateLimit, syncRateLimit,
} from './github/client';
export {
  type AnalyzeRepoOptions, analyzeRepository,
} from './github/repository';
export {
  type OrgRepoSummary, fetchOrgTopRepos, fetchGitHubProfileAndRepos,
} from './github/profile';
export {
  fetchRepoHistoryEvents, fetchAggregatedHistoryGraphQL,
} from './github/history';
export {
  fetchPrBacklog, fetchPrDayDetail,
} from './github/prBacklog';
export {
  type GraphQLCommitAuthorNode, computeBusFactorFromGraphQLCommits,
  analyzeRepositoriesBatchGraphQL,
} from './github/batchAnalysis';
export {
  fetchPortfolioAttentionTimelineGraphQL, fetchPortfolioMotionGraphQL,
} from './github/portfolio';
export {
  fetchPortfolioDevelopersByRange,
} from './github/developers';
export {
  fetchBotActivityReport,
} from './github/botActivity';
export {
  fetchBotBacklogSanitation,
} from './github/botSanitation';
export {
  fetchSanitationSubsetBuckets,
} from './github/sanitationSubset';
export {
  type GitHubTreeApiResponse, type HydrateTruncatedTreeParams, type HydrateTruncatedTreeResult,
  hydrateTruncatedGitTree,
} from './github/treeHydration';
export {
  fetchRepoSubtree, fetchRepoGitTree,
} from './github/trees';
export {
  buildRawGitHubUrl, buildGitHubMediaLfsUrl, fetchBlobRawCDN, fetchBlobRawREST,
  fetchBlobBinaryREST, type GraphQLBlobFetchItem, fetchBlobsBatchGraphQL, fetchAtlasPage,
} from './github/blobs';
