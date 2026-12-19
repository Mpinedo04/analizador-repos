export interface RepoRelease {
  tagName: string;
  name: string | null;
  publishedAt: string;
  htmlUrl: string;
}

export interface RepoMetadata {
  fullName: string;
  owner: string;
  name: string;
  description: string | null;
  htmlUrl: string;
  avatarUrl: string;
  stars: number;
  forks: number;
  language: string | null;
  license: string | null;
  pushedAt: string;
  updatedAt: string;
  createdAt: string;
  archived: boolean;
  defaultBranch: string;
  latestRelease: RepoRelease | null;
}

export interface ContributorShare {
  login: string;
  avatarUrl?: string;
  commits: number;
  percentage: number;
}

export interface BusFactorMetrics {
  top1Pct: number;
  top2Pct: number;
  top3Pct: number;
  totalSampled: number;
  uniqueAuthors: number;
  topContributors: ContributorShare[];
  source: 'recent_commits' | 'contributors';
}

export interface RepoActivityMetrics {
  partial?: boolean;
  openIssues: number;
  openPrs: number;
  created30d: number;
  closed30d: number;
  mergedPrs30d: number | null;
  staleOpen60d: number;
  busFactor: BusFactorMetrics;
}

export type DiagnosisSeverity = 'healthy' | 'warning' | 'danger';

export interface DiagnosisResult {
  label: string;
  description: string;
  severity: DiagnosisSeverity;
  /** True when a structural red alert (PR bottleneck or stale debt) overrides a higher base numeric score */
  isStructuralOverride?: boolean;
}

export interface HealthPillars {
  scorePRs: number;
  scoreIssues: number;
  scoreAbsorcion: number;
  scoreEquilibrio: number;
  scoreFrescura: number;
}

export interface HealthDerivedMetrics {
  baseStars: number;
  prDensity1k: number;
  issueDensity1k: number;
  weightedPressure1k: number;
  prIssueRatio: number;
  absorptionRate30d: number;
  stalePercentage: number;
}

export interface HealthScoreResult {
  globalScore: number;
  pillars: HealthPillars;
  derived: HealthDerivedMetrics;
  diagnosis: DiagnosisResult;
}

export type LoadingPhase = 'idle' | 'metadata' | 'metrics' | 'complete' | 'error';

export interface RepoAnalysis {
  fullName: string;
  loadingPhase: LoadingPhase;
  fromCache: boolean;
  cachedAt: number | null;
  isDemo: boolean;
  metadata: RepoMetadata | null;
  metrics: RepoActivityMetrics | null;
  health: HealthScoreResult | null;
  error: string | null;
  errorType?: 'rate_limit' | 'not_found' | 'network' | 'unknown';
  resetAt?: number | null;
}

export interface RateLimitBucket {
  limit: number;
  remaining: number;
  resetAt: number | null; // epoch ms
}

export interface RateLimitState {
  core: RateLimitBucket;
  search: RateLimitBucket;
  hasToken: boolean;
}

export interface Watchlist {
  id: string;
  name: string;
  repos: string[];
  createdAt: number;
}

export type AppMode = 'radiography' | 'profile' | 'comparator' | 'bot' | 'atlas';

export interface GitHubProfile {
  isDemo?: boolean;
  login: string;
  name: string | null;
  avatarUrl: string;
  bio: string | null;
  htmlUrl: string;
  type: 'User' | 'Organization';
  publicRepos: number;
  followers: number;
}

export interface ProfileRepoItem {
  fullName: string;
  owner: string;
  name: string;
  description: string | null;
  stars: number;
  forks: number;
  language: string | null;
  pushedAt: string;
  archived: boolean;
  isFork: boolean;
  htmlUrl: string;
}

export interface AttentionTimelinePoint {
  // Older cached timelines only carry formatted labels.
  startMs?: number;
  endMs?: number;
  label: string;
  fullRange: string;
  totalClosed: number;
  /** Keyed by repo short name -> closed count in that week */
  counts: Record<string, number>;
  /** Keyed by repo short name -> % share of total closed in that week */
  shares: Record<string, number>;
}

export interface PortfolioAttentionTimeline {
  repos: string[]; // short names matching keys in counts/shares
  points: AttentionTimelinePoint[];
  graphqlCost: number;
  isDemo: boolean;
  fetchedAt?: number;
}

export type MotionRangeKey = '7d' | '30d' | '90d' | 'all';

export interface MotionFramePoint {
  timestamp: number;
  label: string;
  fullDateLabel: string;
  /** X coordinate: closures in this frame/bucket (developer attention) */
  closedInBucket: number;
  createdInBucket: number;
  /** Bucket duration in days (used to compute 30-day equivalent attention pace) */
  bucketDays?: number;
  /** True when this frame falls prior to the repository's creation timestamp */
  isPreCreation?: boolean;
  /** Y coordinate: Health score (0-100) at this timestamp */
  score: number;
  /** Bubble size driver: open PRs + open Issues at this timestamp */
  openTotal: number;
}

export interface RepoMotionTrajectory {
  fullName: string;
  shortName: string;
  color: string;
  frames: MotionFramePoint[];
  scoreDelta: number;
}

export interface PortfolioMotionBundle {
  range: MotionRangeKey;
  fetchedAt: number;
  frameLabels: string[];
  frameFullDates: string[];
  trajectories: RepoMotionTrajectory[];
  graphqlCost: number;
  isDemo: boolean;
}

export type DeveloperRangeKey = '24h' | '7d' | '30d' | '90d' | 'all';

export interface RepoContributorWindowData {
  fullName: string;
  shortName: string;
  /** Total commits in the selected time range (or all-time total for 'all') */
  totalCommitsInRange: number;
  /** Number of commits actually inspected/counted */
  sampledCommits: number;
  /** True if repo had more commits/contributors in the window than sampled */
  truncated: boolean;
  contributors: Array<{
    kind?: 'human' | 'bot' | 'unknown';
    login: string;
    avatarUrl?: string;
    commits: number;
    percentage: number;
  }>;
}

export interface PortfolioDevelopersBundle {
  range: DeveloperRangeKey;
  fetchedAt: number;
  source: 'graphql' | 'rest' | 'demo';
  graphqlCost: number;
  repos: RepoContributorWindowData[];
}

export type ComparisonMetricKey =
  | 'globalScore'
  | 'absorptionRate30d'
  | 'stalePercentage'
  | 'prIssueRatio'
  | 'openPrs'
  | 'openIssues'
  | 'prDensity1k'
  | 'weightedPressure1k'
  | 'stars';

export type TimeRangeKey = '24h' | '3d' | '7d' | '30d' | 'all';

export interface RepoIssueEvent {
  number?: number;
  isPr: boolean;
  createdAt: number; // epoch ms
  closedAt: number | null; // epoch ms
  updatedAt: number; // epoch ms
  pr?: PrFacts;
}

export interface PrFacts {
  title: string;
  merged: boolean | null;
  authorBot: boolean | null;
  actor: { login: string; bot: boolean | null } | null;
  commits?: number;
  infra?: boolean;
  batchRefs?: number[];
}

export interface PrDay {
  startMs: number;
  endMs: number;
  partial: boolean;
  created: number;
  closed: number;
  merged: number | null;
}

export interface PrBacklog {
  fetchedAt: number;
  openAtEnd: number | null;
  days: PrDay[];
}

export interface PrDayDetail {
  fetchedAt: number;
  events: RepoIssueEvent[];
  total: number;
  truncated: boolean;
}

export interface RepoHistoryBundle {
  fullName: string;
  fetchedAt: number;
  events: RepoIssueEvent[];
  sampledCount: number;
  createdSampled?: number;
  closedSampled?: number;
  pagesPerStream?: number;
  /** Earliest timestamp (epoch ms) where BOTH created and closed streams have complete coverage; 0 means full repo history */
  reliableSinceMs: number;
  truncated: boolean;
  isDemo: boolean;
}

export interface AggregatedHistoryBucket {
  startMs: number;
  endMs: number;
  created: number;
  closed: number;
  prsCreated: number;
  prsClosed: number;
}

export interface AggregatedHistoryBundle {
  fullName: string;
  range: TimeRangeKey;
  fetchedAt: number;
  buckets: AggregatedHistoryBucket[];
  graphqlCost: number;
  /** Controls retroactive star scaling in long 'all' spans (false for 90d / short repos) */
  scaleStarsByAge?: boolean;
}

export interface HealthHistoryPoint {
  timestamp: number;
  pointKey?: string;
  label: string;
  fullDateLabel: string;
  globalScore: number;
  scoreAbsorcion: number;
  scorePRs: number;
  scoreIssues: number;
  scoreEquilibrio: number;
  scoreFrescura: number;
  openPrs: number;
  openIssues: number;
  createdInBucket: number;
  closedInBucket: number;
  staleOpen60d: number;
  absorptionRate: number;
  prIssueRatio: number;
  weightedPressure1k: number;
  isOutsideCoverage: boolean;
}

export interface WhatIfPresetRequest {
  id: number;
  openPrs: number;
  openIssues: number;
  absorptionRate30d: number;
  stalePercentage: number;
  reason: string;
}

export type BotActionKind =
  | 'pr_created'
  | 'pr_merged'
  | 'issue_solved'
  | 'issue_created'
  | 'triage_comment';

export type BotRangePreset =
  | '6h'
  | '24h'
  | '3d'
  | '7d'
  | '14d'
  | '30d'
  | '90d'
  | '6m'
  | 'custom';

export interface BotLinkedIssue {
  number: number;
  title: string;
  url: string;
  repoFullName: string;
  state: 'OPEN' | 'CLOSED';
  closedAt?: string | null;
}

export interface BotActivityLabel {
  name: string;
  color?: string;
}

export interface BotActivityEvent {
  id: string;
  kind: BotActionKind;
  timestamp: number; // epoch ms
  repoFullName: string;
  repoShortName: string;
  repoUrl: string;
  number: number;
  title: string;
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft?: boolean;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  labels: BotActivityLabel[];
  linkedIssues?: BotLinkedIssue[];
  stateReason?: string | null;
  detail?: string;
}

export interface BotActiveWorkItem {
  repoFullName: string;
  repoShortName: string;
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  labels: BotActivityLabel[];
  linkedIssues: BotLinkedIssue[];
}

export interface BotMonitorTotals {
  prsCreated: number;
  prsMerged: number;
  prsOpenInRange: number;
  issuesSolved: number;
  issuesCreated: number;
  triageActions: number;
  reposVisited: number;
  repoSwitches: number;
  additions: number;
  deletions: number;
}

export interface BotExactRepoSummary {
  repoFullName: string;
  repoShortName: string;
  repoUrl: string;
  prsCreated: number;
  prsMerged: number;
  issuesSolved: number;
  issuesCreated: number;
  triageActions: number;
  totalActions: number;
  additions: number;
  deletions: number;
  firstSeenMs: number;
  lastSeenMs: number;
}

export interface BotExactTimeBucket {
  startMs: number;
  endMs: number;
  label: string;
  fullRange: string;
  /** Exact total items created by bot in bucket (prsCreated + issuesCreated) */
  exactCreatedTotal: number;
  /** Exact counts by repo short name (top repos + optional 'Otros') */
  repoCounts: Record<string, number>;
  /** Exact counts by action kind */
  byKind: {
    pr_created: number;
    pr_merged: number;
    issue_solved: number;
    issue_created: number;
    triage_comment: number;
  };
}

export interface BotExactTimeline {
  granularityLabel: string;
  topRepos: string[];
  hasOthers: boolean;
  buckets: BotExactTimeBucket[];
}

export interface BotMonitorReport {
  fromCache?: boolean;
  botHandle: string;
  resolvedQueryAuthor: string;
  scope: string;
  /** Optional explicit list of `owner/repo` chosen manually by the user before analyzing */
  selectedRepos?: string[];
  fromMs: number;
  toMs: number;
  fetchedAt: number;
  source: 'graphql' | 'rest' | 'demo';
  graphqlCost: number;
  isDemo: boolean;
  truncated: boolean;
  samplingStrategy?: 'complete' | 'stratified' | 'recent_only';
  totals: BotMonitorTotals;
  events: BotActivityEvent[];
  activeOpenPrs: BotActiveWorkItem[];
  /** Present in GraphQL high-volume windows so ribbon/table/KPIs stay 100% exact without truncation */
  exactRepoSummaries?: BotExactRepoSummary[];
  /** Present in GraphQL reports so timeline bars reflect 100% exact GitHub counts per bucket */
  exactTimeline?: BotExactTimeline;
}

export type SanitationEntityFilter = 'prs' | 'issues' | 'both';
export type SanitationChartView = 'flow' | 'backlog';
export type SanitationVerdictTone = 'draining' | 'slowing' | 'expanding';
export type RepoBotCoverageTier = 'none' | 'partial' | 'merge_train';
export type RepoSanitationDiagnosis =
  | 'draining'
  | 'slowing'
  | 'review_bottleneck'
  | 'stuck_no_bot'
  | 'expanding'
  | 'stable';

export interface SanitationTimeBucket {
  startMs: number;
  endMs: number;
  label: string;
  fullRange: string;
  /** Real PRs created (excluding merge-train batch pattern) */
  prsCreated: number;
  /** Real PRs merged (excluding merge-train batch pattern) */
  prsMerged: number;
  /** Real PRs closed in total: merged + closed-unmerged (excluding batch pattern, for exact backlog conservation) */
  prsClosed: number;
  issuesCreated: number;
  issuesClosed: number;
  /** Temporary integration batch PRs created in this bucket (tracked separately as merge-train load) */
  batchPrs: number;
}

export interface SanitationRepoPhaseMetrics {
  prsCreated: number;
  prsMerged: number;
  prsClosed: number;
  issuesCreated: number;
  issuesClosed: number;
}

export interface SanitationRepoEntry {
  repoFullName: string;
  repoShortName: string;
  repoUrl: string;
  openPrsReal: number;
  openIssues: number;
  openBatchPrs: number;
  early: SanitationRepoPhaseMetrics;
  recent: SanitationRepoPhaseMetrics;
  botRealPrs: number;
  botBatches: number;
  botTriage: number;
  /** Full per-bucket time series per repo (always populated in Demo mode for instant 0ms filtering) */
  perBucket?: SanitationTimeBucket[];
}

export interface SanitationSubsetBuckets {
  signature: string;
  fetchedAt: number;
  graphqlCost: number;
  openPrsRealNow: number;
  openIssuesNow: number;
  openBatchPrsNow: number;
  botStartMs?: number | null;
  mergeTrainStartMs?: number | null;
  buckets: SanitationTimeBucket[];
}

export interface BotBacklogSanitationReport {
  botHandle: string;
  resolvedQueryAuthor: string;
  scope: string;
  /** Optional explicit list of `owner/repo` chosen manually by the user before analyzing */
  selectedRepos?: string[];
  batchPattern: string;
  fromMs: number;
  toMs: number;
  fetchedAt: number;
  source: 'graphql' | 'demo';
  graphqlCost: number;
  isDemo: boolean;
  granularityLabel: string;
  /** Exact epoch ms of bot's first PR/issue in scope (if detected) */
  botStartMs: number | null;
  /** Exact epoch ms of first merge-train batch PR in scope (if detected) */
  mergeTrainStartMs: number | null;
  /** Split boundary epoch ms used for pre-fetched early vs recent per-repo metrics */
  phaseSplitMs: number;
  openPrsRealNow: number;
  openIssuesNow: number;
  openBatchPrsNow: number;
  totalBatchPrsInRange: number;
  buckets: SanitationTimeBucket[];
  repos: SanitationRepoEntry[];
}

// ============================================================================
// Mode 5: Tamaño repos (Interactive 2D/3D Code Structure Explorer)
// ============================================================================

export type AtlasViewDimension = '2d' | '3d' | 'walk';
export type AtlasSizeMetric = 'lines' | 'nonBlank' | 'bytes' | 'files';

export interface GitTreeApiEntry {
  path: string;
  mode: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
  size?: number;
}

export interface CachedGitTree {
  fullName: string;
  owner: string;
  name: string;
  ref: string;
  /** Exact immutable 40-char commit SHA corresponding to this tree snapshot (for bit-identical raw CDN reads) */
  commitSha?: string;
  /** True when the repository is private (skips public raw.githubusercontent.com and uses safe GraphQL/REST) */
  isPrivate?: boolean;
  fetchedAt: number;
  truncated: boolean;
  /** Subtree directories (`dirPath -> treeSha`) that remained truncated after initial BFS hydration and can be loaded on demand */
  unexpandedTrees?: Record<string, string>;
  /** Optional normalized folder paths omitted while fetching or filtering this tree (e.g. `['lean', 'vendor']`) */
  excludedDirs?: string[];
  entries: GitTreeApiEntry[];
}

/** Exact counted lines for a blob SHA; `null` explicitly means confirmed binary/NUL file */
export type AtlasLineCountResult = {
  lines: number;
  nonBlank: number;
} | null;

export interface AtlasLanguageAccum {
  language: string;
  color: string;
  lines: number;
  nonBlank: number;
  bytes: number;
  files: number;
  countedFiles: number;
}

export interface AtlasLanguageStat extends AtlasLanguageAccum {
  /** Percentage (0–100) over the chosen metric within this repo/folder */
  percentage: number;
  /** Exact percentage (0–100) of total files in this repo/folder (includes images, 3D, binaries, etc.) */
  filePercentage: number;
}

export interface AtlasFileEntry {
  path: string;
  name: string;
  dir: string;
  depth: number;
  size: number;
  sha: string;
  text: boolean;
  symlink: boolean;
  binary: boolean;
  done: boolean;
  lines: number;
  nonBlank: number;
  language: string;
  languageColor: string;
}

export interface AtlasDirAgg {
  path: string;
  name: string;
  parentPath: string | null;
  depth: number;
  size: number;
  files: number;
  lines: number;
  nonBlank: number;
  pending: number;
  textFiles: number;
  binaryFiles: number;
  childDirs: string[];
  childFiles: string[];
  languages: Record<string, AtlasLanguageAccum>;
}

export interface AtlasRepoModel {
  /** Historical tree, sized in bytes only. */
  snapshotAt?: number;
  fullName: string;
  owner: string;
  name: string;
  ref: string;
  commitSha?: string;
  isPrivate?: boolean;
  fetchedAt: number;
  truncated: boolean;
  /** Remaining truncated subtrees (`dirPath -> treeSha`) eligible for on-demand hydration when opened */
  unexpandedTrees?: Record<string, string>;
  /** Folder paths currently omitted from this repo model (excluded before fetch or hidden in-place) */
  excludedDirs?: string[];
  isDemo: boolean;
  files: Map<string, AtlasFileEntry>;
  dirs: Map<string, AtlasDirAgg>;
  bySha: Map<string, string[]>;
  /** Incremented whenever blobs complete so UI selectors know to recompute cleanly */
  revision: number;
}
