# RepoPulse

**Where is your review queue falling behind?** RepoPulse shows how quickly GitHub projects close incoming work, which pull requests are piling up and where maintainers might want to look next.

[**Try the interactive demo**](https://analizador-repos.vercel.app/?demo=compare) · [Analyze a repository](https://analizador-repos.vercel.app/) · [Complete guide](https://analizador-repos.vercel.app/guide.html) · [Architecture](docs/ARCHITECTURE.md) · [Contribute](CONTRIBUTING.md) · [Guía en español](GUIA_USO.md)

[![Five simulated projects sorted by repository health, with scores ranging from 42 to 96](docs/screenshots/compare.jpg)](https://analizador-repos.vercel.app/?demo=compare)

The demos run in your browser with **simulated data**. No installation, GitHub account or token is required. RepoPulse is an independent project. The Storytold examples illustrate workflows and make no claims about the organization or its repositories.

## Take a one-minute tour

1. Open [Compare](https://analizador-repos.vercel.app/?demo=compare) and select the **craft-anything** bar. Its health score is 58 out of 100. Why does it trigger a review warning?
2. In [Repo health](https://analizador-repos.vercel.app/?demo=health), check the 30-day flow. The project closed 54 items while 112 arrived. Open **Simulator** and see what happens if the team closes as much work as it receives.
3. Switch to the [organization example](https://analizador-repos.vercel.app/?demo=profile). Scroll to **Team attention radar** and press **Play** to see how the distribution of closures changes over time.

[![Repository report with a review bottleneck warning, 48% absorption and a health score of 58](docs/screenshots/health.jpg)](https://analizador-repos.vercel.app/?demo=health)

The score combines five signals. A large review queue can trigger a warning even when the average looks reassuring. [See the formulas and limitations](docs/ARCHITECTURE.md#how-the-score-works).

## Explore the other views

| View | What to try |
| --- | --- |
| [User / Org](https://analizador-repos.vercel.app/?demo=profile) | Compare each project's share of incoming work with its share of closures. |
| [Bot monitor](https://analizador-repos.vercel.app/?demo=bot) | Press **Play route** to follow a bot across repositories. Switch to **Backlog cleanup** to see what the whole team closed. |
| [Repo size](https://analizador-repos.vercel.app/?demo=atlas) | Press **Expand** to reveal folders, switch from lines to bytes or explore the map in 3D. |

[![Animated route showing a simulated bot switching between seven repositories](docs/screenshots/bot-route.gif)](https://analizador-repos.vercel.app/?demo=bot)

<details>
<summary>View the organization, attention radar, bot monitor and code map screenshots</summary>

[![Organization summary for five simulated repositories](docs/screenshots/profile.jpg)](https://analizador-repos.vercel.app/?demo=profile)

[![Team attention radar with closure shares and health trajectories](docs/screenshots/radar.jpg)](https://analizador-repos.vercel.app/?demo=profile)

[![Bot activity, repository switches and event details](docs/screenshots/bot.jpg)](https://analizador-repos.vercel.app/?demo=bot)

[![2D map of repositories and their subfolders, sized by line count](docs/screenshots/atlas.jpg)](https://analizador-repos.vercel.app/?demo=atlas)

</details>

## Analyze your own project

Open [RepoPulse](https://analizador-repos.vercel.app/) and paste a GitHub URL or `owner/repo`. Use **Ctrl+K** or **⌘K** to jump between tools. The interface starts in English. Choose **Español** in the header to switch languages. Your browser remembers the choice.

- **Live data.** Your browser queries GitHub directly. Public analysis works within GitHub's anonymous limits. Some views need a token for more detailed results. Check **API** for available quota.
- **Local data.** RepoPulse stores preferences, recent searches, cached reports and snapshots in your browser. If you enter a GitHub token, it is saved in plain text in `localStorage`. Use a trusted device and grant only the read access you need. Remove the token through the token dialog and clear site data to erase saved reports.
- **Sharing.** A `?repo=owner/repo` link requests a fresh view of that project using the recipient's browser and permissions. Review URLs, summaries and PNG cards for private details before sharing.

## Run locally

Use Node.js 24 and npm. The demos need no environment variables or backend.

```sh
git clone https://github.com/Mpinedo04/analizador-repos.git
cd analizador-repos
npm ci
npm run dev
```

Open the URL Vite prints, usually [localhost:5173](http://localhost:5173). Run `npm test` for the test suite, `npm run build` to type-check and build `dist/`, and `npm run preview` to serve the build locally.

## Help maintain RepoPulse

**New maintainers are welcome.** If your team would like to take responsibility for a feature or discuss adopting the project, [open an issue](https://github.com/Mpinedo04/analizador-repos/issues/new) describing what you use and what you would like to maintain. Smaller contributions are welcome too. The [contribution guide](CONTRIBUTING.md) includes ways to get started with the built-in demos.

Released under the [MIT License](LICENSE). Copyright © 2026 Mpinedo04.
