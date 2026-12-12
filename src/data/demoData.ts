import type {
  GitHubProfile,
  ProfileRepoItem,
  RepoActivityMetrics,
  RepoAnalysis,
  RepoMetadata,
} from '../types/github';
import { getDemoBotOrgRepos } from '../utils/botMonitor';
import { calculateHealthScore } from '../utils/healthScore';

export interface PresetRepoInfo {
  fullName: string;
  tagline: string;
  tag: string;
}

export const QUICK_PRESETS: PresetRepoInfo[] = [
  {
    fullName: 'storytold/photocraft',
    tagline: 'Editor visual moderno open-source',
    tag: 'Creativo',
  },
  {
    fullName: 'storytold/craft-anything',
    tagline: 'Motor modular de creación interactiva',
    tag: 'Framework',
  },
  {
    fullName: 'boykopovar/AnyPS5',
    tagline: 'Utilidad comunitaria y ecosistema PS5',
    tag: 'Comunidad',
  },
];

interface DemoRepoSeed {
  metadata: RepoMetadata;
  metrics: RepoActivityMetrics;
}

const daysAgoISO = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

const demoAvatar = (letter: string) =>
  'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#312e65"/><text x="24" y="33" text-anchor="middle" fill="#c7d2fe" font-family="sans-serif" font-weight="bold" font-size="26">${letter}</text></svg>`
  );

const DEMO_SEEDS: DemoRepoSeed[] = [
  {
    metadata: {
      fullName: 'storytold/photocraft',
      owner: 'storytold',
      name: 'photocraft',
      description:
        'Herramienta de edición y composición visual con pipeline de filtros GPU en tiempo real.',
      htmlUrl: 'https://github.com/storytold/photocraft',
      avatarUrl: demoAvatar('S'),
      stars: 4820,
      forks: 312,
      language: 'TypeScript',
      license: 'MIT',
      pushedAt: daysAgoISO(1),
      updatedAt: daysAgoISO(1),
      createdAt: daysAgoISO(420),
      archived: false,
      defaultBranch: 'main',
      latestRelease: {
        tagName: 'v1.8.2',
        name: 'v1.8.2 — Aceleración WebGPU',
        publishedAt: daysAgoISO(9),
        htmlUrl: 'https://github.com/storytold/photocraft/releases/tag/v1.8.2',
      },
    },
    metrics: {
      openIssues: 42,
      openPrs: 11,
      created30d: 68,
      closed30d: 74,
      mergedPrs30d: 31,
      staleOpen60d: 8,
      busFactor: {
        top1Pct: 44,
        top2Pct: 68,
        top3Pct: 82,
        totalSampled: 50,
        uniqueAuthors: 8,
        source: 'recent_commits',
        topContributors: [
          { login: 'elena-core', commits: 22, percentage: 44 },
          { login: 'marcos-gpu', commits: 12, percentage: 24 },
          { login: 'sara-ui', commits: 7, percentage: 14 },
          { login: 'dev-tomas', commits: 5, percentage: 10 },
        ],
      },
    },
  },
  {
    metadata: {
      fullName: 'storytold/craft-anything',
      owner: 'storytold',
      name: 'craft-anything',
      description:
        'Arquitectura extensible de nodos y plugins impulsados por IA para flujos creativos.',
      htmlUrl: 'https://github.com/storytold/craft-anything',
      avatarUrl: demoAvatar('S'),
      stars: 2940,
      forks: 465,
      language: 'TypeScript',
      license: 'Apache-2.0',
      pushedAt: daysAgoISO(2),
      updatedAt: daysAgoISO(2),
      createdAt: daysAgoISO(290),
      archived: false,
      defaultBranch: 'main',
      latestRelease: {
        tagName: 'v0.14.0',
        name: 'v0.14.0',
        publishedAt: daysAgoISO(24),
        htmlUrl: 'https://github.com/storytold/craft-anything/releases/tag/v0.14.0',
      },
    },
    metrics: {
      openIssues: 58,
      openPrs: 84,
      created30d: 112,
      closed30d: 54,
      mergedPrs30d: 19,
      staleOpen60d: 46,
      busFactor: {
        top1Pct: 58,
        top2Pct: 78,
        top3Pct: 88,
        totalSampled: 50,
        uniqueAuthors: 6,
        source: 'recent_commits',
        topContributors: [
          { login: 'alex-arch', commits: 29, percentage: 58 },
          { login: 'elena-core', commits: 10, percentage: 20 },
          { login: 'nora-sdk', commits: 5, percentage: 10 },
          { login: 'contrib-bot', commits: 3, percentage: 6 },
        ],
      },
    },
  },
  {
    metadata: {
      fullName: 'boykopovar/AnyPS5',
      owner: 'boykopovar',
      name: 'AnyPS5',
      description:
        'Suite comunitaria de herramientas, automatizaciones y utilidades para dispositivos PS5.',
      htmlUrl: 'https://github.com/boykopovar/AnyPS5',
      avatarUrl: demoAvatar('B'),
      stars: 1650,
      forks: 198,
      language: 'C++',
      license: 'GPL-3.0',
      pushedAt: daysAgoISO(5),
      updatedAt: daysAgoISO(4),
      createdAt: daysAgoISO(510),
      archived: false,
      defaultBranch: 'main',
      latestRelease: {
        tagName: 'v2.3.1',
        name: 'v2.3.1',
        publishedAt: daysAgoISO(38),
        htmlUrl: 'https://github.com/boykopovar/AnyPS5/releases/tag/v2.3.1',
      },
    },
    metrics: {
      openIssues: 94,
      openPrs: 26,
      created30d: 44,
      closed30d: 26,
      mergedPrs30d: 7,
      staleOpen60d: 52,
      busFactor: {
        top1Pct: 74,
        top2Pct: 88,
        top3Pct: 94,
        totalSampled: 50,
        uniqueAuthors: 4,
        source: 'recent_commits',
        topContributors: [
          { login: 'boykopovar', commits: 37, percentage: 74 },
          { login: 'k-driver', commits: 7, percentage: 14 },
          { login: 'ps-helper', commits: 3, percentage: 6 },
          { login: 'patcher99', commits: 3, percentage: 6 },
        ],
      },
    },
  },
  {
    metadata: {
      fullName: 'storytold/canvas-engine',
      owner: 'storytold',
      name: 'canvas-engine',
      description: 'Motor ligero de renderizado 2D/WebGL para editores colaborativos.',
      htmlUrl: 'https://github.com/storytold/canvas-engine',
      avatarUrl: demoAvatar('S'),
      stars: 1240,
      forks: 88,
      language: 'Rust',
      license: 'MIT',
      pushedAt: daysAgoISO(3),
      updatedAt: daysAgoISO(3),
      createdAt: daysAgoISO(610),
      archived: false,
      defaultBranch: 'main',
      latestRelease: {
        tagName: 'v0.9.4',
        name: 'v0.9.4',
        publishedAt: daysAgoISO(12),
        htmlUrl: 'https://github.com/storytold/canvas-engine/releases/tag/v0.9.4',
      },
    },
    metrics: {
      openIssues: 19,
      openPrs: 5,
      created30d: 28,
      closed30d: 32,
      mergedPrs30d: 14,
      staleOpen60d: 3,
      busFactor: {
        top1Pct: 38,
        top2Pct: 64,
        top3Pct: 80,
        totalSampled: 50,
        uniqueAuthors: 8,
        source: 'recent_commits',
        topContributors: [
          { login: 'marcos-gpu', commits: 19, percentage: 38 },
          { login: 'rust-lina', commits: 13, percentage: 26 },
          { login: 'elena-core', commits: 8, percentage: 16 },
        ],
      },
    },
  },
  {
    metadata: {
      fullName: 'storytold/legacy-exporter',
      owner: 'storytold',
      name: 'legacy-exporter',
      description: 'CLI de exportación a formatos heredados PSD, EPS y PDF vectorial.',
      htmlUrl: 'https://github.com/storytold/legacy-exporter',
      avatarUrl: demoAvatar('S'),
      stars: 760,
      forks: 112,
      language: 'Python',
      license: 'MIT',
      pushedAt: daysAgoISO(76),
      updatedAt: daysAgoISO(45),
      createdAt: daysAgoISO(980),
      archived: false,
      defaultBranch: 'main',
      latestRelease: {
        tagName: 'v1.1.0',
        name: 'v1.1.0',
        publishedAt: daysAgoISO(240),
        htmlUrl: 'https://github.com/storytold/legacy-exporter/releases/tag/v1.1.0',
      },
    },
    metrics: {
      openIssues: 118,
      openPrs: 34,
      created30d: 26,
      closed30d: 6,
      mergedPrs30d: 1,
      staleOpen60d: 114,
      busFactor: {
        top1Pct: 86,
        top2Pct: 96,
        top3Pct: 100,
        totalSampled: 50,
        uniqueAuthors: 3,
        source: 'recent_commits',
        topContributors: [
          { login: 'old-maintainer', commits: 43, percentage: 86 },
          { login: 'alex-arch', commits: 5, percentage: 10 },
          { login: 'sara-ui', commits: 2, percentage: 4 },
        ],
      },
    },
  },
  {
    metadata: {
      fullName: 'storytold/design-tokens',
      owner: 'storytold',
      name: 'design-tokens',
      description: 'Sistema compartido de tokens de diseño, tipografía y temas accesibles.',
      htmlUrl: 'https://github.com/storytold/design-tokens',
      avatarUrl: demoAvatar('S'),
      stars: 590,
      forks: 41,
      language: 'TypeScript',
      license: 'MIT',
      pushedAt: daysAgoISO(4),
      updatedAt: daysAgoISO(4),
      createdAt: daysAgoISO(360),
      archived: false,
      defaultBranch: 'main',
      latestRelease: {
        tagName: 'v3.2.0',
        name: 'v3.2.0',
        publishedAt: daysAgoISO(15),
        htmlUrl: 'https://github.com/storytold/design-tokens/releases/tag/v3.2.0',
      },
    },
    metrics: {
      openIssues: 14,
      openPrs: 4,
      created30d: 18,
      closed30d: 17,
      mergedPrs30d: 9,
      staleOpen60d: 2,
      busFactor: {
        top1Pct: 52,
        top2Pct: 76,
        top3Pct: 90,
        totalSampled: 50,
        uniqueAuthors: 5,
        source: 'recent_commits',
        topContributors: [
          { login: 'sara-ui', commits: 26, percentage: 52 },
          { login: 'elena-core', commits: 12, percentage: 24 },
          { login: 'dev-tomas', commits: 7, percentage: 14 },
        ],
      },
    },
  },
];

function seedToAnalysis(seed: DemoRepoSeed): RepoAnalysis {
  const health = calculateHealthScore({
    stars: seed.metadata.stars,
    openPrs: seed.metrics.openPrs,
    openIssues: seed.metrics.openIssues,
    created30d: seed.metrics.created30d,
    closed30d: seed.metrics.closed30d,
    staleOpen60d: seed.metrics.staleOpen60d,
  });

  return {
    fullName: seed.metadata.fullName,
    loadingPhase: 'complete',
    fromCache: false,
    cachedAt: Date.now(),
    isDemo: true,
    metadata: seed.metadata,
    metrics: seed.metrics,
    health,
    error: null,
  };
}

export function getDemoRepoAnalysis(fullName?: string): RepoAnalysis {
  if (fullName) {
    const found = DEMO_SEEDS.find(
      (s) => s.metadata.fullName.toLowerCase() === fullName.toLowerCase()
    );
    if (found) return seedToAnalysis(found);
    const extra = getDemoBotOrgRepos().find(repo => repo.fullName.toLowerCase() === fullName.toLowerCase());
    if (extra) {
      // Additional projects that only appear in the bot demo.
      return seedToAnalysis({
        metadata: { ...DEMO_SEEDS[0].metadata, ...extra, latestRelease: null, updatedAt: extra.pushedAt },
        metrics: {
          ...DEMO_SEEDS[0].metrics,
          openIssues: Math.ceil(extra.stars / 30),
          openPrs: Math.ceil(extra.stars / 70),
        },
      });
    }
  }
  return seedToAnalysis(DEMO_SEEDS[0]);
}

export function getAllDemoAnalyses(): RepoAnalysis[] {
  return DEMO_SEEDS.map(seedToAnalysis);
}

export function getDemoOrgAnalyses(orgName?: string): RepoAnalysis[] {
  if (orgName) {
    const filtered = DEMO_SEEDS.filter(
      (s) => s.metadata.owner.toLowerCase() === orgName.toLowerCase()
    );
    if (filtered.length > 0) return filtered.map(seedToAnalysis);
  }
  return DEMO_SEEDS.map(seedToAnalysis);
}

export function getDemoProfileBundle(): {
  profile: GitHubProfile;
  repos: ProfileRepoItem[];
  analyses: Record<string, RepoAnalysis>;
} {
  const storytoldSeeds = DEMO_SEEDS.filter(
    (s) => s.metadata.owner.toLowerCase() === 'storytold'
  );

  const profile: GitHubProfile = {
    login: 'storytold',
    name: 'Storytold (Demo)',
    isDemo: true,
    avatarUrl: demoAvatar('S'),
    bio: 'Ecosistema de herramientas creativas y motores open-source (datos de demostración).',
    htmlUrl: 'https://github.com/storytold',
    type: 'Organization',
    publicRepos: storytoldSeeds.length,
    followers: 1240,
  };

  const repos: ProfileRepoItem[] = storytoldSeeds.map((s) => ({
    fullName: s.metadata.fullName,
    owner: s.metadata.owner,
    name: s.metadata.name,
    description: s.metadata.description,
    stars: s.metadata.stars,
    forks: s.metadata.forks,
    language: s.metadata.language,
    pushedAt: s.metadata.pushedAt,
    archived: s.metadata.archived,
    isFork: false,
    htmlUrl: s.metadata.htmlUrl,
  }));

  const analyses: Record<string, RepoAnalysis> = {};
  storytoldSeeds.forEach((s) => {
    analyses[s.metadata.fullName.toLowerCase()] = seedToAnalysis(s);
  });

  return { profile, repos, analyses };
}
