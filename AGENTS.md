# AGENTS.md — RepoPulse Codebase Guide

> **Purpose:** Fast, zero-guesswork architecture map for AI coding agents. Read this before searching the workspace so you can jump directly to the exact file.

## 1. Overview & Commands

- **Project:** **RepoPulse v2.1** — 100% client-side GitHub repository & org/family health analyzer (separates stars/hype from open PRs, open issues, 30-day absorption, stale +60d queue, Bus Factor, and cross-repo developer attention).
- **Stack:** React 18 · TypeScript 5 · Vite 6 · Tailwind CSS 3 · Recharts 2 · Three.js · Lucide React · Vitest 2.
- **UI Language & Theme:** The UI defaults to **English**. The header offers English and Spanish and saves the choice in `repopulse_language`. Dark theme (`#09090b` page, `#111114` cards, `#27272a` borders, `JetBrains Mono` for metrics).
- **Commands:**
  - `npm run dev` — Vite dev server (default `http://localhost:5173`)
  - `npm test` — Vitest unit test suite (`vitest run`, 33 files / 198 tests)
  - `npm run build` — TypeScript check + production bundle (`tsc -b && vite build`)

---

## 2. File Map (Where Everything Lives)

### Entry & Core Shell
| File | Responsibility |
| :--- | :--- |
| `README.md`, `CONTRIBUTING.md`, `docs/ARCHITECTURE.md`, `LICENSE` | English project overview, contribution workflow, data flow and scoring reference, MIT license. Keep `GUIA_USO.md` available in Spanish. |
| `docs/screenshots/` | English screenshots and bot route GIF from built-in demos only. |
| `guide.html`, `src/guide.tsx`, `src/guide.css` | Complete guide in a separate Vite entry. Keep the footer link at the end of the quick guide and the topic anchors stable. Demos open in a new tab. |
| `src/data/guide.ts`, `guide.test.ts` | Paired Spanish and English long-form copy, screenshots and search. Tests cover quick-guide anchors, demo links, localization and search. Keep this content out of the main app bundle. |
| `src/utils/demoLinks.ts`, `demoLinks.test.ts` | Allowlisted startup links for `?demo=health`, `profile`, `compare`, `bot` (route tab) and `atlas`. A known demo takes precedence over `?repo=`. Never pass demo URL values to GitHub. |
| `src/i18n/index.ts`, `en.ts` and `index.test.ts` | Typed Spanish source messages with English translations, locale selection, persistence and tests. Use `tr` for UI strings and `translateLabel` for known app-generated labels. Keep GitHub content, user input, cache keys and domain identifiers unchanged. Read translated labels at render time and include `locale` when memoizing formatted output. |
| `src/App.tsx` | Root state & 5-mode switcher (`radiography` \| `profile` \| `comparator` \| `bot` \| `atlas`), repo loading, demo loaders, Token modal, Guide sidebar, global `Ctrl+K` / `⌘K` Command Palette (`atlasBridgeRef`) & Share Card modal state. |
| `src/hooks/useSlidingIndicator.ts` | GPU sliding pill/underline hook (`useSlidingIndicator`, supporting horizontal & vertical tracking via `ResizeObserver`) + zero-rerender card pointer glow handler (`handleGlowPointerMove`). |
| `src/index.css` | Local Inter and JetBrains Mono fonts, responsive report styles, shared controls, sliding indicators (`.rp-nav-indicator`, `.rp-slide-pill`), shimmer skeletons, card glow, radar pings, focus ripple, holographic 3D tilt, modal/drawer animations, keyboard focus, mobile navigation, reduced motion and range slider styles. |
| `src/types/github.ts` | All domain types (`RepoAnalysis`, `HealthPillars`, `HealthDerivedMetrics`, `HealthScoreResult`, `PortfolioAttentionTimeline`, `PortfolioMotionBundle`, `PortfolioDevelopersBundle`, `BotMonitorReport`, `BotActivityEvent`, `BotBacklogSanitationReport`, `SanitationTimeBucket`, `SanitationRepoEntry`, `AtlasRepoModel`, `AtlasDirAgg`, `AtlasFileEntry`, `AtlasLanguageStat`, `AtlasViewDimension`, `AtlasSizeMetric`, `TimeRangeKey`, `MotionRangeKey`, `DeveloperRangeKey`, `BotRangePreset`). |
| `src/data/demoData.ts` | Built-in offline demo repos & `storytold` Craft family (`getAllDemoAnalyses`, `getDemoRepoAnalysis`, `getDemoProfileBundle`). |
| `src/data/demoAtlasData.ts` | Offline 5-repo `storytold` universe (`buildDemoAtlasFamily`, `buildDemoAtlasSingle`, `demoHeat`, `demoTrack`) with 100% exact line counts, 3–4 folder levels, and diverse languages for `Tamaño repos`. |

### API & Persistence (`src/services/`)
| File | Responsibility & Key Exports |
| :--- | :--- |
| `src/services/activity.ts`, `activity.test.ts`, `src/hooks/useActivity.ts` | GraphQL attribution. Radar requests closing actors, Bot Impact requests authors and issue resolution evidence. Run at most two batches of three searches per report concurrently, with 32 calls total. Check distinct IDs per stream before batch filtering. Keep cancellation and the token-scoped 15-minute memory cache. |
| `src/utils/attribution.ts`, `attribution.test.ts` | Classify actors, assign contributions, filter motion and commits, build offline examples. |
| `src/components/ActorSelector.tsx`, `src/components/bot/BotImpact.tsx` | Shared activity selector and status, selected account vs community contributions, charts and repository matrix. |
| `src/services/githubApi.ts` | Stable REST and GraphQL exports. See the GitHub API module map below for implementations. |
| `src/services/codeAtlasLoader.ts` | Exact LOC loader (`CodeAtlasLoader`) with strict anti-loop finite state machine: public repos read immutable commit-pinned snapshots via `raw.githubusercontent.com` (0 API quota, 6 concurrent GETs); private repos/fallback use serialized GraphQL batches (~40 blobs/pt, max 1 in flight + spacing to avoid secondary rate limits) and throttled REST fallback (max 2 concurrent, single attempt). |
| `src/services/atlasCodeFetcher.ts` and `atlasCodeFetcher.test.ts` | LRU SHA-cached file source fetcher for Atlas hover code peek & double-click in-page viewer (`raw.githubusercontent.com` 0-quota primary for public repos, REST fallback for private, offline realistic demo source for demo repos). |
| `src/services/atlasHistory.ts` and `atlasHistory.test.ts` | On-demand REST commit details (bounded concurrency 2–4) and sampled trees through `fetchAtlasPage` with cancellation, request budgets and a bounded 15-minute memory cache in `storage.ts`. |
| `src/services/codeAtlasLoader.test.ts` | 6 unit tests covering multi-path priority, 0 API quota on public repos, zero infinite loops on GraphQL `null` misses, throttled REST fallback, serial GraphQL concurrency, and clean raw-CDN demotion for private repos. |
| `src/services/githubApi.test.ts` | API utility & error-handling tests. |
| `src/services/githubContracts.test.ts` | Shared quota, caching, bot queries, fallback, sampling and sanitation through the public API. |
| `src/services/prBacklog.test.ts` | Tests for `fetchPrBacklog` and `fetchPrDayDetail` in `github/prBacklog.ts` via `githubApi.ts`, including pagination, cache isolation, REST fields and batch lookup. |
| `src/services/snapshots.ts` | Local measurement pairs for “¿Qué ha cambiado?” (`recordRepo`, `recordBot`, `getRepoChange`, `getBotChange`, `clearSnapshots`), weighted pillar contributions and isolated demo baselines. |
| `src/services/snapshots.test.ts` | Pair rotation, freshness, eligibility, scope matching, weighted deltas, storage failures and selective clearing. |
| `src/services/storage.ts` | `localStorage` persistence with 15-min TTL (`CACHE_TTL_MS`): PAT token, cached repos, REST/GraphQL histories, 2D motion bundles, time-ranged developer bundles, bot monitor reports, backlog sanitation reports & subsets, Git trees (`repopulse_tree_v1:`), watchlists, recent repos, plus immutable blob LOC SHA cache (`repopulse_loc_sha_v1`, 6,000-entry LRU cap). |

### Pure Domain Logic & Tests (`src/utils/`)
| File | Responsibility & Key Exports |
| :--- | :--- |
| `src/utils/healthScore.ts` | 5-pillar 0–100 Health Score (`calculateHealthScore`: Absorción 35%, Carga PRs 25%, Carga Issues 15%, Equilibrio PR/Issue 15%, Frescura 10%; unified 70/40 traffic-light & diagnosis cutoffs + 2 structural danger overrides + clean-inactive guard). **Do not alter weights/formulas unless explicitly asked.** |
| `src/utils/healthScore.test.ts` | 8 unit tests locking the Health Score formula. |
| `src/utils/historyBuilder.ts` | Reconstructs historical health timelines from dual-stream REST (`buildHealthTimeline`) or exact GraphQL buckets (`buildTimelineFromAggregatedBuckets`). |
| `src/utils/historyBuilder.test.ts` | 6 unit tests covering timeline reconstruction & conservation buckets. |
| `src/utils/prBacklog.ts` and `prBacklog.test.ts` | UTC windows, queue reconstruction, intake and closure signals, rolling five-minute peak, batch reference intersection and actor breakdown. |
| `src/utils/portfolioAttention.ts` | Portfolio attention & Radar math: `computePortfolioAttention`, `classifyAttentionQuadrant`, `computeDynamicMotionThreshold`, `interpolateMotionFrame`, `buildDemoAttentionTimeline`, `buildDemoMotionBundle`, `buildDemoDevelopersBundle`, `aggregateAndSortDevelopers`. |
| `src/utils/portfolioAttention.test.ts` | 5 unit tests covering quadrants, 6-week flow, 2D motion interpolation, and developer range/sorting. |
| `src/utils/botMonitor.ts` | Bot Monitor analytics & route animation math: `parseBotHandle` (`app/<slug>` + GraphQL/REST login normalization), `parseScopeInput`, `normalizeSelectedRepos`, `buildExplicitReposQualifier` (up to 12 manually chosen repos), `getDemoBotOrgRepos`, `extractLinkedIssueNumbersFromBody`, `computeBotRepoSummaries`, `hydrateExactRepoSummaries`, `computeBotTransitions`, `buildBotBucketGrid` (calendar-day aligned grid), `buildBotTimeBuckets`, `layoutRepoStations`, `computeBotAnimationState`, `buildDemoBotMonitorReport`. |
| `src/utils/botMonitor.test.ts` | 7 unit tests covering bot identity parsing, scope parsing, manual repo normalization/qualifier, PR closing refs, custom-range demo & bucketing, calendar-day alignment/exact repo hydration, and Bézier animation snapshots. |
| `src/utils/botSanitation.ts` | Backlog Sanitation domain logic: `buildBatchExclusionQualifier` (`NOT in:title "..."`), `buildBatchInclusionQualifier`, `matchesBatchPattern`, `buildSanitationBucketGrid`, `computeSanitationSeries` (backward queue conservation), `computeSanitationComparison`, `classifySanitationVerdict`, `evaluateSanitationRepos`, `classifyRepoSanitationDiagnosis`, `aggregateSubsetFromPerRepoBuckets`, `buildDemoBacklogSanitationReport` (8 default `storytold` repos + extra catalog repos when selected manually). |
| `src/utils/botSanitation.test.ts` | 7 unit tests covering batch exclusion, absorption math, backward backlog conservation, verdicts, repo diagnoses, subset recalculation, and manual `selectedRepos` filtering. |
| `src/utils/codeAtlas.ts` | Exact LOC & language engine (`BINARY_EXT`, `MAX_TEXT_BYTES`, `ancestors`, `isTextCandidate`, `countLines`, `applyLinesToFile`, `applyBlobLinesToRepo`, `buildAtlasRepoModel`, 45-language Linguist palette, 7-level `DEPTH_LEVEL_PALETTE`, `getLanguageBreakdown`, `mergeRepoLanguages`, shared global scaling `computeSphereRadius` / `computeFileSquareSize`). |
| `src/utils/codeAtlas.test.ts` | 4 unit tests covering exact line counting (CRLF/LF/NUL/binary), symlink & extension filtering, recursive aggregation + SHA deduplication, and language composition percentages. |
| `src/utils/atlasHistory.ts` and `atlasHistory.test.ts` | Per-commit path counts, heat colors, selection of historical snapshots, shared chronological playback, scale and totals. |
| `src/utils/codeAtlasPhysics.ts` | Multi-repo floating bubble graph & 2D/3D force physics with spatial neighbor lookup (`buildVisibleAtlasGraph` with shared global scale + 80-file expandable cluster grouping, `syncPhysicsBodies`, `stepAtlasPhysics` with frame-rate-compensated `dt`, `warmUpPhysics` time-budgeted settle, `collectSubtreeKeys`, `translateSubtree`, `countPinnedBodies`, `unpinAllBodies`). |
| `src/utils/atlasSimulation.ts`, `atlasPhysics.worker.ts` and `atlasSimulation.test.ts` | Shared simulation (`WORKER_THRESHOLD = 512`), transferable position buffers, real `dt` compensation, live drag merge (`markManualMove` preserves dragged nodes while neighbors keep reacting), settling, worker fallback and parity checks against all-pairs physics. |
| `src/utils/codeAtlasPhysics.test.ts` | 3 unit tests covering shared multi-repo sizing, folder expansion/collapse, cluster grouping, finite 2D/3D physics settling, and drag-and-pin subtree translation. |
| `src/utils/repoPulseEcg.ts` and `repoPulseEcg.test.ts` | Deterministic P-QRS-T cardiac waveform & ECG telemetry profile (`buildRepoEcgProfile`, `sampleEcgWaveform`) derived strictly from real health score and 30d flow. |
| `src/utils/botComets.ts` and `botComets.test.ts` | Deterministic air-traffic comet trails, landing shockwaves and floating `+1` action badges (`computeBotCometVisuals`) for `BotRouteMap`. |
| `src/utils/atlasTour.ts` and `atlasTour.test.ts` | Guided cinematic tour stop builder (`buildAtlasTourStops`) for `Tamaño repos` (Size top modules & Heat top active files). |
| `src/utils/atlasGridLayout.ts` and `atlasGridLayout.test.ts` | `computeAtlasGridLayout` centers folders/repos above files/clusters in 2D and 3D. Each section uses `ceil(sqrt(visible count))` columns, largest first in row order. Expand section widths by up to 30% through spacing while preserving node sizes. Use `fitAtlasGrid` for both projections and dock the legend below the canvas. |
| `src/utils/codeHighlight.ts` and `codeHighlight.test.ts` | Zero-dependency XSS-safe single-line syntax tokenizer (`tokenizeCodeLine`) for Atlas hover code peek & in-page code viewer. |
| `src/utils/commandPalette.ts` and `commandPalette.test.ts` | Universal `Ctrl+K` command builder & accent-insensitive scored filter (`buildCommandItems`, `filterCommandItems`) covering modes, actions, repos and loaded Atlas files. |
| `src/utils/shareCardExport.ts` and `shareCardExport.test.ts` | Client-side 1200×630 2× HiDPI Canvas PNG card renderer (`renderShareCardCanvas`, 3 themes) & payload builders for Radiografía, Comparador and Tamaño repos. |
| `src/utils/format.ts` | `formatCompactNumber`, `getISODateDaysAgo`, `parseRepoInput`, relative date helpers. |

### UI Components (`src/components/`)
- **Shared Chrome:**
  - `LanguageSelector.tsx` — Shared language control for the header and the standalone guide.
  - `FullGuide.tsx` — Search, linked chapters, desktop and mobile contents, demo links and screenshots in the complete guide.
  - `Header.tsx` — Language selector, top navigation with sliding indicator, ECG busy logo, `Ctrl K` launcher, rate-limit badge, GitHub Token button (with live `.rp-radar-ping`), Guide toggle. Shares the five mode labels, icons and order in `src/data/sections.ts` with the guide.
  - `CommandPaletteModal.tsx` — Universal glassmorphic `Ctrl+K` / `⌘K` `<dialog>` searching modes, actions, recent/open repos, and loaded Atlas files/folders.
  - `ShareCardModal.tsx` — Interactive 3D holographic tilt preview `<dialog>` with 3-theme sliding switcher, PNG download and clipboard image copy.
  - `GuideSidebar.tsx` — Docked guide on desktop and a native modal drawer on mobile. Mode walkthroughs, expandable answers, PR events, score, local history and GitHub token. Opening a topic leaves the current mode intact until the explicit navigation button is used.
  - `TokenModal.tsx` — PAT input/clear modal (saved only in browser `localStorage`).
  - `RateLimitBanner.tsx` — Friendly rate-limit/auth error banner.
  - `ModePanel.tsx` — Keeps visited modes mounted and inactive panels inert. Use `usePanelVisible` to suspend animations and overlays in hidden panels. `App.tsx` saves scroll position per mode.
  - `QueryPanel.tsx` — Mode headings, demo actions and collapsible query controls. The profile-to-monitor shortcut reopens the form.
  - `PulseArt.tsx` — Decorative inline SVG per mode. The moving stroke respects reduced motion and pauses in inactive modes. `public/pulse.svg` is the brand mark and favicon.
  - `DemoSpotlight.tsx` — Offline preview for each mode, populated from the existing demos.
  - `ScoreDial.tsx` — Shared health gauge in previews, repo reports and portfolio summaries. `PortfolioSummary.tsx` presents the Profile and Comparator summaries, using the existing rankings from each view.
  - `Changes.tsx` — `ScoreChange`, `RepoChanges`, `PortfolioChanges` and `BotChanges` for the four modes.
  - `Tooltip.tsx` — `InfoTooltip` portal for hover, touch and keyboard focus. Escape dismisses it.
- **Mode 1 — Radiografía (`src/components/radiography/`):**
  - `RadiographyView.tsx` — Single-repo query and offline example.
  - `RepoReport.tsx` — Shared single-repo and profile detail report with sticky section navigation, scroll highlighting and controlled simulator.
  - `PrBacklogChart.tsx`, `PrClosureDetail.tsx` — Evolución → Eventos de PRs. Daily queue and flows, optional title filter and day-level investigation with links to evidence.
  - `VerdictHeader.tsx`, `RepoPulseEcg.tsx` (live canvas ECG oscilloscope), `ActionableInsights.tsx`, `KpiGrid.tsx` (`.rp-glow-card` + shimmer), `PillarsBreakdown.tsx` (animated mount bars + 40/70 dividers), `FlowAndRiskPanel.tsx`, `HealthHistoryChart.tsx` (`24h/3d/7d/30d/all` GraphQL/REST chart), `WhatIfSimulator.tsx` (interactive score simulator with live animated `ScoreDial` and pillar bars).
- **Mode 2 — Usuario / Org & Radar de Atención del Equipo (`src/components/profile/`):**
  - `ProfileExplorerView.tsx` — Search any GitHub user/org, select repos, batch analyze, review movers and Radar, open full radiography and return with filters, focus and scroll preserved, plus shortcut to `Monitor Bot`.
  - `DeveloperAttentionPanel.tsx` — **Radar de Atención del Equipo**: owns unified `visibleRepos` (hiding/showing a repo recalculates the top 100% stacked ribbon, verdict banner, Matrix, Flow & Shared Devs simultaneously) and `hoveredRepoFullName` (cross-hover spotlight across all tabs); directly renders the 100% ribbon, share pills (click to toggle, Aislar button or double-click to solo, `↗` to open radiography), and Tab 2 (`Flujo en el tiempo` 6-week Recharts stacked `AreaChart`).
  - `AttentionMotionMatrix.tsx` — Tab 1 (`Matriz Atención vs. Salud`): 60fps `requestAnimationFrame` SVG 2D motion chart (`viewBox 920x380`), Play/Pause/Reset, `0.5x/1x/2x`, timeframes (`7d/30d/90d/all`), scrubber, trails, smart filters (`Todos/Mejorando/Empeorando/Cambiaron de zona`), repo toggle chips, dynamic X-axis rescale, and bubble hover glow (`#rpBubbleGlow`). Bubble radius encodes `openTotal` (`openPrs + openIssues`) via sqrt scale (`7px..17px`, `+3.5px` on hover).
  - `SharedDevelopersPanel.tsx` — Tab 3 (`Desarrolladores compartidos`): 5 time ranges (`24h/7d/30d/90d/all`), sort by `repos` \| `commits` \| `repoPct` (any repo max % or specific visible project dropdown) + asc/desc toggle, `Solo compartidos (≥2 repos)` filter, per-developer proportional bar, and Radar visibility/hover sync.
- **Mode 3 — Comparador (`src/components/comparator/`):**
  - `ComparatorView.tsx`, `WatchlistBar.tsx`, `ComparisonChart.tsx` (all repos or a pair), `ComparisonTable.tsx` (sortable changes, optional columns, mobile cards and row details). Both use metric definitions in `metrics.ts`.
- **Mode 4 — Monitor Bot (`src/components/bot/`):**
  - `BotMonitorView.tsx` — Custom date/time range bot tracker (`6h..6m` + custom, pre-configured for `autocraft-bot[bot]` in `storytold` + offline Demo), manual pre-analysis org repo picker integration, 6 KPIs, live "En qué está trabajando ahora mismo" open PRs panel, unified repo visibility ribbon/pills (`visibleRepos` + `hoveredRepoFullName`), and 4 tabs (default: `Saneamiento del Backlog`).
  - `BotRepoPicker.tsx` — Collapsible pre-analysis checkbox selector for organization scopes (fetches org repos via `fetchGitHubProfileAndRepos` or offline `getDemoBotOrgRepos`), with search, sort (`Recientes` \| `Estrellas` \| `A–Z`), fork/archived toggles, `Top 6` / `Top 12` / `Limpiar`, up to 12 selected repos, and `Volver a automático`.
  - `BotBacklogSanitation.tsx` — Featured Tab 1 (`Saneamiento del Backlog`): configurable merge-train batch exclusion (`Integration batch`), separate merge-train load pill, auto/manual milestones (`Inicio del bot` / `Merge train`), Before-vs-With-Bot verdict & 4 comparative KPIs, dual-view Recharts chart (`Flujo y % absorción` with 100% line & milestone markers | `Backlog acumulado` via backward conservation) for `PRs reales | Issues | Ambos`, and sortable Family Repo Sanitation Matrix with sparklines, coverage tiers, diagnosis badges, and `↗ Radiografía` links.
  - `BotRouteMap.tsx` — 60fps `requestAnimationFrame` SVG constellation (`viewBox 920x446`) animating the bot flying along curved Bézier arcs between repo stations with toggleable color-coded `Cometas` trails, landing shockwaves & floating `+1` badges, action ripples, Play/Pause/Reset, `0.5x/1x/2x/4x`, `Solo saltos`, scrubber with repo-switch ticks, live telemetry HUD, and top transition corridors.
  - `BotTimelineChart.tsx` — Adaptive-granularity stacked bar chart (by repo or by action kind) + per-repo breakdown table with direct `↗ Radiografía` links.
  - `BotWorkLog.tsx` — Searchable & filterable reverse-chronological feed of PRs created/merged, issues solved, issues created, and triage comments with linked-issue badges.
- **Mode 5 — Tamaño repos (`src/components/atlas/`):**
  - `CodeAtlasView.tsx` — Repo size studio for 1–12 repos. Composes lazy canvases and panels. See the Atlas studio module map below.
  - `useAtlasHistory.ts` and `AtlasHistoryBar.tsx` — Tamaño, Calor · 30 d and Evolución controls, activity ranking, partial coverage, common playback clock and graph transitions.
  - `useAtlasSimulation.ts` — Owns the lazy physics worker and releases it on hide or unmount.
  - `atlasFileSprites.ts` — Shared 2D file drawing, bounded file sprite cache (`AtlasFileSprites`) and glossy depth/heat sphere+aura sprite cache (`AtlasSphereSprites`). Zoomed or highlighted nodes keep crisp vector rendering.
  - `AtlasInstances.ts`, `AtlasInstances2D.ts` and `AtlasInstances.test.ts` — Reusable WebGL instanced batches for 3D (`22×16` spheres, file cubes, outlines, `6×44` language arcs, links, `pickAnalyticalSphere`) and orthographic 2D (`AtlasInstances2D`: 5 draw calls with SDF shaders for backdrop/grid, edges, file squares, glossy spheres/badges, and outer language rings, plus `hitTest2DWorld` and in-place metric updates).
  - `CodeAtlas2DWebGLCanvas.tsx` — Lazy-loaded Three.js Orthographic WebGL 2D canvas (shares async `three` chunk) for 60fps rendering of 5,000+ nodes, cursor zoom (`{ passive: false }`), drag-and-pin subtrees, rAF-coalesced hover HUD, style-diffed HTML labels (capped at 96), and automatic fallback to `CodeAtlas2DCanvas`.
  - `CodeAtlas2DCanvas.tsx` — Optimized Canvas 2D fallback (unit-scaled file/sphere sprites, batched edges, screen-space LOD, native `{ passive: false }` wheel zoom, non-overlapping labels capped at 96). Suspends `requestAnimationFrame` via `usePanelVisible()`.
  - `CodeAtlas3DCanvas.tsx` — Lazy-loaded Three.js WebGL 3D universe (`MeshPhysicalMaterial` spheres, tilted planetary language torus rings, lit 3D cubes with `EdgesGeometry`, `OrbitControls`, zoom-adaptive `FogExp2` via `computeAdaptive3DFogDensity` + extended zoom out up to `8500`, camera-plane raycast 3D node drag-and-pin with subtree follow, starfield, non-overlapping projected HTML labels, and graceful WebGL fallback to 2D).
  - `CodeAtlasWalkCanvas.tsx` — Lazy-loaded first-person gallery. See the Walk gallery module map below. `WalkOverlays.tsx` provides teleport (T) and map (M). `AtlasMediaViewer.tsx` and `walkThreeMedia.ts` handle interactive media. Layout and audio live in `src/utils/atlasGalleryLayout.ts` and `src/utils/walkAudio.ts` with matching tests.
  - `walk/gallery.test.ts` — Offline lobby rendering, input visibility, event cleanup and animation cancellation.
  - `AtlasInspectorPanel.tsx` — Side inspector with multi-repo comparative size bars, clickable breadcrumb navigation, exact LOC/non-blank/bytes/files breakdown, full language percentages, sortable children list, **`Ver código`** in-page modal trigger, and `↗ Radiografía` / GitHub links.
  - `AtlasHoverHud.tsx` — Floating dark telemetry card showing exact lines, language breakdown bar, debounced **Vista previa del código** peek for files, and click/double-click hints on hover.
  - `AtlasCodeModal.tsx` — In-page native `<dialog>` multi-format viewer (code with syntax highlighting & search, raster/SVG zoom viewer, interactive Three.js `.glb/.gltf` orbit & `.hdr` 360° dome viewer via `AtlasMediaViewer`, and native `<audio>`/`<video>` players) with `E`-key close & FPS auto-resume in Walk Mode.

### Module map after the split

Line counts refer to the original files at `4dc323a`. Start with the relevant module below. [Architecture](docs/ARCHITECTURE.md#module-map) links to each file.

#### GitHub API · `src/services/github/`

From `githubApi.ts` (6,368 lines). Public re-exports for API consumers. Import sibling modules directly inside `github/` to keep the request queue and rate-limit state shared and avoid circular imports.

- `client.ts` — HTTP headers, errors, rate limits and the shared REST Search queue.
- `search.ts` — Search qualifiers, timestamps and batched GraphQL counts.
- `repository.ts` — Single-repository analysis, releases and bus factor.
- `batchAnalysis.ts` — GraphQL analysis in groups of three and commit-author aggregation.
- `profile.ts` — User and organization profiles, repository lists and top projects.
- `history.ts` — REST issue and PR streams, actors and aggregated GraphQL history.
- `prBacklog.ts` — PR backlog windows and paged evidence for a selected day.
- `portfolio.ts` — Six-week attention timeline and motion frames.
- `developers.ts` — Developer contributions by time range and REST fallback.
- `botActivity.ts` — Bot report orchestration, caching and transport choice.
- `botContext.ts` — Bot identity, repository scope, filters and time window.
- `botFields.ts` — GraphQL fragments, node types, labels and linked issues.
- `botGraphql.ts` — GraphQL activity queries and alternate bot login.
- `botRest.ts` — REST activity search and fallback report.
- `botSampling.ts` — High-volume sampling, exact timelines and repository totals.
- `botEvents.ts` — Event assembly, deduplication and final GraphQL report.
- `botSanitation.ts` — Project backlog queries, batch filters, milestones and buckets.
- `sanitationMatrix.ts` — Per-repository sanitation metrics and coverage.
- `sanitationSubset.ts` — Bucket queries for the selected subset.
- `trees.ts` — Git tree and subtree loading, immutable revision and privacy.
- `treeHydration.ts` — Parsing and bounded recovery of truncated trees.
- `blobs.ts` — Raw and LFS URLs, text and binary blobs, GraphQL batches and Atlas pages.

#### Atlas studio · `src/components/atlas/studio/`

From `CodeAtlasView.tsx` (3,227 lines). Composes the landing page, canvases and panels. Keep the React hooks in `useAtlasStudio` unconditional across the empty, demo and live states.

- `useAtlasStudio.ts` — Hook composition and shared studio model.
- `studioTypes.ts` — View props, command bridge, search items and repository limit.
- `useStudioState.ts` — UI state, refs, fullscreen and Inspector visibility.
- `useStudioGraph.ts` — Visible graph, line counting, history and selected branch state.
- `useRepoLoading.ts` — Live and demo loading, organization search and subtree hydration.
- `useRepoActions.ts` — Hide, isolate, remove or exclude items, search and clear the LOC cache.
- `useAtlasNavigation.ts` — Node selection, branch expansion, focus and Walk navigation.
- `useAtlasLegend.ts` — Merged language totals and legend filters.
- `useStudioTour.ts` — Tour playback and layout switching.
- `useAtlasCommands.ts` — Command palette bridge, share card, file viewer and FPS resume.
- `AtlasRepoPicker.tsx` — Add repositories from input, organization search or existing selections.
- `AtlasRepoBar.tsx` — Repository visibility, measurement progress, pause and cache controls.
- `AtlasToolbar.tsx` — Dimensions, metrics, search and viewport controls.
- `AtlasBranchControls.tsx` — Branch actions, loading status, errors and notices.
- `AtlasLegend.tsx` — Interactive graph legend and filters.
- `AtlasInspectorDock.tsx` — Inspector layout and callbacks.

#### Walk gallery · `src/components/atlas/walk/`

From `CodeAtlasWalkCanvas.tsx` (2,879 lines). Lazy-loaded first-person canvas, reticle and WebGL fallback. The renderer outlives individual rooms. Room changes should release room resources without duplicating the animation loop or event handlers.

- `useWalkGallery.ts` — Hook composition for the gallery.
- `walkTypes.ts` — Props, targets, movement constants and lighting preferences.
- `useWalkState.ts` — Player and scene refs, room plan, search catalog, audio and UI state.
- `useWalkNavigation.ts` — Room transitions, target actions, overlays and automatic tour.
- `useWalkRenderer.ts` — Renderer, camera, picking, resize and cleanup.
- `walkInput.ts` — Keyboard, pointer lock, dragging and WebGL context loss.
- `walkAnimation.ts` — Frame loop, movement, collision, hover effects and minimap.
- `useWalkRoom.ts` — Room construction, cancellation and disposal.
- `roomArchitecture.ts` — Lighting, walls, floor, ceiling and room banner.
- `roomSurfaces.ts` — Interactive doors, framed artwork and image loading.
- `roomExhibits.ts` — Code monoliths, pedestals, 3D models and HDR previews.
- `textures.ts` — Procedural textures for the floor, signs, artwork and screens.
- `emblems.ts` — Three.js meshes for file emblems.
- `WalkBreadcrumbs.tsx` — Parent, path and wing navigation.
- `WalkControls.tsx` — Lighting, audio, map, teleport and tour controls.
- `WalkPrompts.tsx` — Interaction hints, overlays and empty-room messages.

---

## 3. Critical Invariants & Known Pitfalls

1. **Geometric Quadrant Invariant (`AttentionMotionMatrix.tsx` & `portfolioAttention.ts`):**
   Every bubble's quadrant color **must** strictly match `(x >= splitX, y >= 70)` using the exact same `splitX` as the 4 SVG background `<rect>` quadrants. Never classify bubbles with one threshold and draw dividers with another.
2. **Zero-Flicker Hover Rule (`DeveloperAttentionPanel.tsx`, `AttentionMotionMatrix.tsx`, `SharedDevelopersPanel.tsx`):**
   - Never mount/unmount variable-height elements *above* hoverable pill rows (causes vertical layout shift under the pointer → infinite `mouseenter`/`mouseleave` flicker). Place dynamic hover readouts in a fixed-height container (`h-7`) *below* the pills.
   - Never change `scale`, `padding`, or `font-weight` on hover inside `flex-wrap` pill containers; highlight using `borderColor`, `boxShadow`, `backgroundColor`, and `color` only.
3. **Unified Radar Visibility & React Hook Rules (`DeveloperAttentionPanel.tsx`):**
   - Radar filters closures by closing or merging actor and commits by author. Preserve global demand and health. Only All includes unidentified actors. Bot contribution views credit merged PR authors and use the explicit closing PR for issues when present. Keep the Global view separate.
   - Keep all `useMemo`/`useEffect`/`useCallback` calls strictly **above** `if (fullSummary.entries.length < 2) return null;`.
   - Always check the early-return guard against `fullSummary.entries.length` (never `activeSummary.entries.length`), so soloing 1 repo doesn't unmount the Radar.
   - Preserve each repo's color from `fullSummary.entries` when hiding repos so remaining colors never reshuffle.
4. **Recharts Dark Theme Gotchas:**
   - Always pass custom dark tooltips or explicit light `itemStyle`/`labelStyle` so tooltip text is never dark-on-dark.
   - On 100% stacked `AreaChart`, set `domain={[0, 100]}`, `ticks={[0, 25, 50, 75, 100]}`, and `allowDataOverflow` to prevent floating-point `100.10000000000001%` ticks.
5. **GitHub API & Quota Discipline:**
   - Avoid REST `/search/issues` (only 10 req/min unauthenticated) whenever GraphQL (5,000 pts/h with PAT) or Core REST works.
   - Cache any new multi-repo endpoint for 15 minutes in `src/services/storage.ts`.
   - Keep **Demo mode** (`storytold` profile + demo repos) fully working with zero network calls for fast local/browser testing.
6. **Measurement history**
   - Only persist complete, successful, fresh measurements. Skip cached reads, partial or truncated reports, demo data and What-If simulations. Keep at most two per repo or comparable bot query, independent of the 15-minute API cache.
   - Match bot identity, resolved author, scope, normalized repo set, source, sampling strategy and range preset or exact custom dates. Hide bot deltas during subset filtering. Keep direct bot counters separate from project sanitation.
   - Reuse `calculateHealthScore` and `PILLAR_WEIGHTS` for historical comparisons. Clear only the snapshot namespace from the Guide. Demo fonts, example avatars, reports and drill-downs must work offline.
7. **PR backlog events**
   - Use UTC calendar days. Include merges once in closures and distinguish authors from closing actors. Do not infer low intake on an incomplete day or attribute all simultaneous closures to a batch.
   - Reuse REST history or offline demo events. Load GraphQL counts only when opening the view, and paged details only for the requested day. Cache separately by repo, window and batch filter. Keep this data separate from Health Score and local snapshots.
8. **Tamaño repos (`atlas`) exact LOC & 2D/3D rendering**
   - Never present partial or estimated byte-derived line counts as exact: always distinguish `✓ 100% exacto` (`pending === 0`) from in-progress `X+ líneas…` and `⚠ Incompleto`.
   - Blob line counts are cached immutably by Git blob `sha` in `repopulse_loc_sha_v1` (independent of the 15-min API TTL) and deduplicated across duplicate files via `bySha`.
   - Fetch activity and playback only on explicit selection. Count each commit once per path. Unknown activity in partial reports stays gray. Use sampled trees on a shared UTC timeline with fixed byte scaling. Historical models never enter the live line-count loader. Demo history is offline.
   - Preserve the full visible graph and original force distances. Use 2-tier exact spatial neighbor lookup + pre-indexed Worker springs, run off-thread `warmUpSteps` for `>= 512` nodes, keep at most one physics step in flight, preserve in-flight replies on metric-only line-count updates, and preserve manually dragged positions on live worker merges so neighbors still react organically. Decouple high-frequency `CodeAtlasLoader` ticks & debounced `localStorage` persistence (`flushLocShaCache`) from heavy 5k-node graph rebuilds. Promote pending paths once per repo when expanding a level.
   - Keep `CodeAtlas2DWebGLCanvas` and `CodeAtlas3DCanvas` lazy-loaded so `three` remains in an async chunk, keep `CodeAtlas2DCanvas` as automatic fallback if WebGL is unavailable, and suspend all `requestAnimationFrame` loops whenever `!usePanelVisible()`.

---

## 4. Verification Before Finishing

1. Run `npm test && npm run build` — all Vitest tests and `tsc -b && vite build` must pass with 0 errors.
2. For UI changes, visually inspect on `http://localhost:5173` using the built-in **Demo (`storytold`)** portfolio and confirm 0 console errors.
3. Update this `AGENTS.md` whenever you add/rename files, routes, or core invariants.
