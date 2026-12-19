# RepoPulse architecture

[Overview](../README.md) · [Contributing](../CONTRIBUTING.md) · [Interactive example](https://analizador-repos.vercel.app/?demo=health)

RepoPulse is a React 18 and TypeScript application built with Vite. A static host serves `dist/`. The browser requests data, computes metrics and renders the views. Running an instance requires no application server, database, scheduled job or shared GitHub credential.

## From input to report

```mermaid
flowchart TD
    Start["App.tsx · navigation and user input"] --> Choice{"Data source"}
    Choice -->|Example| Demo["Bundled fixtures and generators"]
    Choice -->|Live| Cache{"Usable cached report?"}
    Cache -->|No| API["githubApi.ts · REST and GraphQL"]
    API --> GitHub["GitHub"]
    GitHub --> API
    API --> Compute["Scoring and aggregation"]
    Compute --> Report["Typed report"]
    Cache -->|Yes| Report
    Demo --> Report
    Report --> UI["React views, charts and exports"]
    Compute -->|Eligible fresh reports| Local["Local cache and snapshots"]
```

### Application shell

[main.tsx](../src/main.tsx) mounts [App.tsx](../src/App.tsx). The shell owns the selected mode, repository and portfolio analyses, comparison list, shared dialogs and scroll positions. [ModePanel](../src/components/ModePanel.tsx) keeps visited views mounted and makes inactive ones inert. Use `usePanelVisible` to suspend animation loops and overlays when a view is hidden.

[demoLinks.ts](../src/utils/demoLinks.ts) recognizes five startup values. A recognized `?demo=` takes precedence over `?repo=owner/repo` so a demo link cannot accidentally start a live analysis. An unknown value leaves the normal startup path intact. A successful live repository lookup replaces the demo parameter with `repo`. These are entry links, not a serialization of every filter or open panel.

| URL parameter | UI mode | Example source |
| --- | --- | --- |
| `?demo=health` | Repo health | [demoData.ts](../src/data/demoData.ts), single report |
| `?demo=profile` | User / Org | Profile bundle and [portfolio generators](../src/utils/portfolioAttention.ts) |
| `?demo=compare` | Compare | Five analyses from the same demo organization |
| `?demo=bot` | Bot monitor | [Bot activity](../src/utils/botMonitor.ts) and [backlog cleanup](../src/utils/botSanitation.ts), starting on the route tab |
| `?demo=atlas` | Repo size | [demoAtlasData.ts](../src/data/demoAtlasData.ts), loaded through the atlas bridge |

### Live requests and persistence

[githubApi.ts](../src/services/githubApi.ts) handles GitHub requests, rate limits and data normalization. [github.ts](../src/types/github.ts) defines the shared types. To trace a live lookup, start at `handleAnalyzeSingle` in the shell and follow `analyzeRepository` into the service.

1. Parse the input and cancel superseded work. Render loading and partial states while more expensive requests finish.
2. Count issues and pull requests separately. GitHub's combined open-item count includes pull requests. Throttle REST Search. With a token, multi-repository analysis can batch up to three repositories per GraphQL request and fall back to REST.
3. Compute the diagnosis and synchronize completed live results across views. Keep partial failures visible so a missing metric cannot pass for a measured zero.
4. Reuse eligible analyses for 15 minutes via [storage.ts](../src/services/storage.ts). [snapshots.ts](../src/services/snapshots.ts) separately retains the two latest comparable measurements for change summaries. Cached reads and demos do not advance those measurements. Bot comparisons also exclude truncated or recent-only samples.

The optional token is stored unencrypted in `localStorage` under `repopulse_github_token` and read by the GitHub request layer. Preferences, recent projects, saved comparisons, analysis caches and snapshots also live in the browser. Removing a token does not erase all of this data. Clear the site's browser storage when leaving a shared device. Never embed a token in the frontend build, URL or sample data.

## How the score works

[healthScore.ts](../src/utils/healthScore.ts) computes the weighted mean below, rounds once and clamps the result to 0–100. Densities use `1,000 × count / max(stars, 100)`. The denominator floor limits the effect of small star counts.

| Signal | Weight | Contribution before weighting |
| --- | ---: | --- |
| 30-day absorption | 35% | `min(100, 100 × closed / max(created, 1))` |
| Open PR load | 25% | `100 / (1 + PR density / 40)` |
| Open issue load | 15% | `100 / (1 + issue density / 80)` |
| PR to issue balance | 15% | `100 / (1 + max(0, PRs / max(issues, 1) − 0.5))` |
| Freshness | 10% | 100 minus the percentage of open items inactive for at least 60 days |

The raw absorption rate can exceed 100% as a team clears older work. Its scoring contribution tops out at 35 points. A project with no open items, arrivals or closures receives 100% absorption and a separate inactive label. In the demo, 54 closures divided by 112 arrivals gives about 48% absorption and 16.9 of the 35 available points.

The normal diagnosis bands start at 40 and 70. Two checks take priority over those bands without changing the numeric score.

- More than 50 open PRs and a PR-to-issue ratio above 1.2 flag possible review or CI pressure.
- More than 60% stale work and absorption below 40% flag stagnation.

The score is a triage heuristic. Repository popularity, issue policies, release cadence and automated closures can all affect it. Use the underlying counts before drawing conclusions about a team.

## Specialized views

- **History.** [historyBuilder.ts](../src/utils/historyBuilder.ts) reconstructs past states from event streams or aggregated buckets. Keep merges within PR closures when computing the backlog. Counting a merge again as a separate removal understates the queue. Look for coverage limits before comparing time ranges.
- **Team attention.** [portfolioAttention.ts](../src/utils/portfolioAttention.ts) compares shares of closures and arrivals across the selected repositories. Closures are a proxy for attention. They do not measure hours or individual productivity.
- **Activity attribution.** [The activity service](../src/services/activity.ts) pages through creation and closure windows. Searches over 1,000 results are split by time. A 32-request budget limits large analyses and the UI flags incomplete coverage. Results are cached in memory for 15 minutes. [Attribution rules](../src/utils/attribution.ts) distinguish the closing or merging actor used by the radar from the PR author credited for contributions. Shared developer percentages use commit authors within the selected group. Health and incoming demand stay global.
- **Bot contributions.** The selected account and community views use visible matrix repositories. They credit an issue to the author of its closing PR when available, otherwise to the closing actor. A configured batch receives no credit. Unidentified contributors remain in the denominator. Acceptance and pending counts follow items created in the interval. Resolution totals also include work opened earlier. The resulting difference measures contributions, while Global uses all closures for queue accounting. Reopens can limit reconstruction from the current GitHub state.
- **Bot monitor.** Direct activity describes the selected account. Project cleanup includes work by other contributors in the same scope. Keep integration batches separate when interpreting backlog changes. A smaller queue alone cannot establish that a bot caused the change.
- **Repo size.** [codeAtlasLoader.ts](../src/services/codeAtlasLoader.ts) combines Git trees with progressive file measurements. Public files can be read at a pinned commit from GitHub's raw host. Authenticated API paths handle private data. Preserve estimated versus exact counts during loading. [atlasSimulation.ts](../src/utils/atlasSimulation.ts) moves physics to a [worker](../src/utils/atlasPhysics.worker.ts) at 512 nodes. WebGL views are lazy-loaded, with a Canvas fallback for 2D.

## Localization and delivery

The [language module](../src/i18n/index.ts) defaults to English and remembers Spanish in `repopulse_language`. Spanish source strings are typed keys in [en.ts](../src/i18n/en.ts). Translate at render time and keep GitHub text, paths and internal identifiers intact. See the [contribution workflow](../CONTRIBUTING.md#interface-and-translations).

Run `npm run build` to type-check and create the static site. Serve `dist/` at the origin root. Vite builds two entries. The application uses `index.html` for live and demo queries. The [complete guide](https://analizador-repos.vercel.app/guide.html) uses `guide.html` so its articles and screenshots load separately from the dashboard. Preserve its section IDs when editing the guide. Test a direct demo URL and a section link such as `/guide.html#score` after deployment.
