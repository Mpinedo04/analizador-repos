import {
  AlertTriangle,
  ArrowUpRight,
  Bookmark,
  Box,
  Building2,
  Check,
  CheckCircle2,
  ChevronUp,
  Circle,
  FoldVertical,
  Import,
  KeyRound,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Plus,
  RotateCw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  UnfoldVertical,
  X,
  Zap,
} from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildDemoAtlasFamily } from '../../data/demoAtlasData';
import { CodeAtlasLoader } from '../../services/codeAtlasLoader';
import {
  GitHubApiError,
  fetchGitHubProfileAndRepos,
  fetchRepoGitTree,
} from '../../services/githubApi';
import {
  clearLocCache,
  getCachedBlobLines,
  getLocCacheCount,
} from '../../services/storage';
import type {
  AtlasRepoModel,
  AtlasSizeMetric,
  AtlasViewDimension,
  ProfileRepoItem,
  Watchlist,
} from '../../types/github';
import {
  buildAtlasRepoModel,
  formatBytes,
  formatDirLinesLabel,
  formatExactInt,
  makeNodeKey,
} from '../../utils/codeAtlas';
import { type AtlasGraphNode, buildVisibleAtlasGraph } from '../../utils/codeAtlasPhysics';
import { formatCompactNumber, parseOrgInput, parseRepoInput } from '../../utils/format';
import { DemoSpotlight } from '../DemoSpotlight';
import { QueryPanel } from '../QueryPanel';
import { RateLimitBanner } from '../RateLimitBanner';
import { AtlasInspectorPanel } from './AtlasInspectorPanel';
import { CodeAtlas2DCanvas } from './CodeAtlas2DCanvas';

// Lazy-load Three.js WebGL 3D canvas into its own chunk so initial page load stays fast
const CodeAtlas3DCanvas = lazy(() => import('./CodeAtlas3DCanvas'));

interface CodeAtlasViewProps {
  hasToken: boolean;
  watchlists: Watchlist[];
  /** Optional list of already-loaded repos from Comparator or Profile so user can import them in 1 click */
  importableRepoNames: string[];
  onOpenRadiography: (fullName: string, fromDemo?: boolean) => void;
  onOpenTokenModal: () => void;
}

const MAX_MULTI_REPOS = 12;

export function CodeAtlasView({
  hasToken,
  watchlists,
  importableRepoNames,
  onOpenRadiography,
  onOpenTokenModal,
}: CodeAtlasViewProps) {
  // Multi-repo loaded models
  const [repos, setRepos] = useState<AtlasRepoModel[]>([]);
  const [visibleRepoKeys, setVisibleRepoKeys] = useState<Set<string>>(() => new Set());
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [expandedClusterKeys, setExpandedClusterKeys] = useState<Set<string>>(() => new Set());
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [, setRevisionTick] = useState(0);

  // Visualization options
  const [dimension, setDimension] = useState<AtlasViewDimension>('2d');
  const [metric, setMetric] = useState<AtlasSizeMetric>('lines');
  const [showLabels, setShowLabels] = useState(true);
  const [autoRotate3D, setAutoRotate3D] = useState(true);
  const [languageFilter, setLanguageFilter] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [focusRequest, setFocusRequest] = useState<{ key: string; seq: number } | null>(null);
  const [fitSignal, setFitSignal] = useState(0);

  // Inputs & Org multi-repo picker state
  const [repoInput, setRepoInput] = useState('');
  const [orgInput, setOrgInput] = useState('');
  const [loadingRepo, setLoadingRepo] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<{
    message: string;
    isRateLimit: boolean;
    resetAt?: number | null;
  } | null>(null);

  const [orgPickerOpen, setOrgPickerOpen] = useState(false);
  const [orgPickerLoading, setOrgPickerLoading] = useState(false);
  const [orgPickerLogin, setOrgPickerLogin] = useState<string | null>(null);
  const [orgPickerRepos, setOrgPickerRepos] = useState<ProfileRepoItem[]>([]);
  const [orgSelected, setOrgSelected] = useState<Set<string>>(() => new Set());
  const [orgFilter, setOrgFilter] = useState('');
  const [orgHideForks, setOrgHideForks] = useState(true);
  const [orgHideArchived, setOrgHideArchived] = useState(true);
  const [orgSort, setOrgSort] = useState<'pushed' | 'stars' | 'name'>('pushed');

  const [locCacheCount, setLocCacheCount] = useState(() => getLocCacheCount());
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);

  const loaderRef = useRef<CodeAtlasLoader | null>(null);
  if (!loaderRef.current) {
    loaderRef.current = new CodeAtlasLoader(() => {
      setRevisionTick((n) => n + 1);
      setLocCacheCount(getLocCacheCount());
    });
  }

  useEffect(() => {
    const loader = loaderRef.current;
    return () => {
      loader?.dispose();
    };
  }, []);

  // When user saves a GitHub Token mid-session, unlock GraphQL batching automatically
  useEffect(() => {
    if (hasToken && loaderRef.current) {
      loaderRef.current.resetFailedState();
      loaderRef.current.setPaused(false);
      for (const r of repos) {
        if (!r.isDemo && (r.dirs.get('')?.pending ?? 0) > 0) {
          loaderRef.current.enqueue(r, '', false);
        }
      }
      setRevisionTick((n) => n + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasToken]);

  const loaderStatus = loaderRef.current.getStatus();

  const reposByFullName = useMemo(
    () => new Map(repos.map((r) => [r.fullName.toLowerCase(), r])),
    [repos]
  );

  const visibleRepos = useMemo(
    () => repos.filter((r) => visibleRepoKeys.has(r.fullName.toLowerCase())),
    [repos, visibleRepoKeys]
  );

  // Build unified visible graph across ALL visible repos
  const graph = useMemo(
    () =>
      buildVisibleAtlasGraph({
        repos,
        visibleRepoKeys,
        expandedKeys,
        expandedClusterKeys,
        metric,
      }),
    // Revision numbers inside each repo trigger graph rebuild when exact line counts stream in
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      repos,
      repos.map((r) => r.revision).join(','),
      visibleRepoKeys,
      expandedKeys,
      expandedClusterKeys,
      metric,
    ]
  );

  const selectedNode = selectedKey ? graph.nodeByKey.get(selectedKey) ?? null : null;

  // Global exact progress counters across all loaded non-demo repos
  const globalProgress = useMemo(() => {
    let totalFiles = 0;
    let pendingFiles = 0;
    let truncatedRepos: string[] = [];
    for (const r of repos) {
      const root = r.dirs.get('');
      if (!root) continue;
      totalFiles += root.files;
      pendingFiles += root.pending;
      if (r.truncated) truncatedRepos.push(r.fullName);
    }
    const doneFiles = Math.max(0, totalFiles - pendingFiles);
    const pct = totalFiles > 0 ? Math.round((doneFiles / totalFiles) * 100) : 100;
    return { totalFiles, pendingFiles, doneFiles, pct, truncatedRepos };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repos, repos.map((r) => r.revision).join(',')]);

  // Load 1 or multiple real GitHub repositories and add them to the floating space
  const loadRepositories = useCallback(
    async (fullNames: string[], options: { replace?: boolean } = {}) => {
      const { replace = false } = options;
      const targets = fullNames
        .map((n) => parseRepoInput(n))
        .filter((p): p is { owner: string; repo: string; fullName: string } => Boolean(p))
        .slice(0, MAX_MULTI_REPOS);

      if (targets.length === 0) return;

      setApiError(null);
      setFormError(null);
      setLoadingRepo(true);

      if (replace) {
        loaderRef.current?.clearAll();
        setRepos([]);
        setVisibleRepoKeys(new Set());
        setExpandedKeys(new Set());
        setExpandedClusterKeys(new Set());
        setSelectedKey(null);
        setLanguageFilter(null);
      }

      const loadedBatch: AtlasRepoModel[] = [];
      let lastError: { message: string; isRateLimit: boolean; resetAt?: number | null } | null = null;

      for (let i = 0; i < targets.length; i += 1) {
        const t = targets[i];
        setLoadingLabel(
          targets.length > 1
            ? `Cargando árbol ${i + 1}/${targets.length}: ${t.fullName}`
            : `Cargando árbol de ${t.fullName}…`
        );
        try {
          const tree = await fetchRepoGitTree(t.owner, t.repo);
          const model = buildAtlasRepoModel(tree, getCachedBlobLines, false);
          loadedBatch.push(model);
          loaderRef.current?.registerRepo(model);
          loaderRef.current?.enqueue(model, '', false);
        } catch (err) {
          const isRateLimit = err instanceof GitHubApiError && err.type === 'rate_limit';
          lastError = {
            message:
              err instanceof GitHubApiError
                ? err.message
                : `No se pudo cargar el árbol de "${t.fullName}".`,
            isRateLimit,
            resetAt: err instanceof GitHubApiError ? err.resetAt : null,
          };
          if (isRateLimit) break;
        }
      }

      if (loadedBatch.length > 0) {
        setRepos((prev) => {
          // Drop demo repos automatically when user loads live GitHub repos (unless already live)
          const base = replace ? [] : prev.filter((r) => !r.isDemo);
          const byKey = new Map(base.map((r) => [r.fullName.toLowerCase(), r]));
          for (const m of loadedBatch) {
            byKey.set(m.fullName.toLowerCase(), m);
          }
          return Array.from(byKey.values()).slice(0, MAX_MULTI_REPOS);
        });

        setVisibleRepoKeys((prev) => {
          const next = new Set(replace ? [] : prev);
          if (!replace) {
            // Remove old demo keys if switching to live
            for (const r of repos) {
              if (r.isDemo) next.delete(r.fullName.toLowerCase());
            }
          }
          for (const m of loadedBatch) {
            next.add(m.fullName.toLowerCase());
          }
          return next;
        });

        const firstKey = makeNodeKey(loadedBatch[0].fullName, 'dir', '');
        setSelectedKey((prev) => (replace || !prev ? firstKey : prev));
        setFitSignal((n) => n + 1);
      }

      if (lastError) {
        setApiError(lastError);
      }

      setLoadingRepo(false);
      setLoadingLabel(null);
      setLocCacheCount(getLocCacheCount());
    },
    [repos]
  );

  const handleLoadDemoFamily = useCallback(() => {
    loaderRef.current?.clearAll();
    const demoRepos = buildDemoAtlasFamily();
    setApiError(null);
    setFormError(null);
    setOrgPickerOpen(false);
    setRepos(demoRepos);
    setVisibleRepoKeys(new Set(demoRepos.map((r) => r.fullName.toLowerCase())));
    setExpandedKeys(new Set());
    setExpandedClusterKeys(new Set());
    setLanguageFilter(null);
    setSearchQuery('');
    setSelectedKey(makeNodeKey(demoRepos[0].fullName, 'dir', ''));
    setFitSignal((n) => n + 1);
  }, []);

  const handleAddSingleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseRepoInput(repoInput);
    if (!parsed) {
      setFormError('Escribe un repositorio válido como owner/repo o pega su URL de GitHub.');
      return;
    }
    setRepoInput('');
    void loadRepositories([parsed.fullName], { replace: false });
  };

  const handleSearchOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseOrgInput(orgInput);
    if (!parsed) {
      setFormError('Escribe un usuario u organización válidos (ej. storytold, vercel).');
      return;
    }
    setFormError(null);
    setApiError(null);
    setOrgPickerLoading(true);
    setOrgPickerOpen(true);

    try {
      const { profile, repos: listed } = await fetchGitHubProfileAndRepos(parsed);
      setOrgPickerLogin(profile.login);
      setOrgPickerRepos(listed);
      // Pre-select top 4 active non-fork non-archived repos for immediate convenience
      const defaults = listed
        .filter((r) => !r.isFork && !r.archived)
        .slice(0, 4)
        .map((r) => r.fullName.toLowerCase());
      setOrgSelected(new Set(defaults));
    } catch (err) {
      setApiError({
        message:
          err instanceof GitHubApiError
            ? err.message
            : `No se pudieron listar los repos de "${parsed}".`,
        isRateLimit: err instanceof GitHubApiError && err.type === 'rate_limit',
        resetAt: err instanceof GitHubApiError ? err.resetAt : null,
      });
      setOrgPickerOpen(false);
    } finally {
      setOrgPickerLoading(false);
    }
  };

  const filteredOrgRepos = useMemo(() => {
    const q = orgFilter.trim().toLowerCase();
    return orgPickerRepos
      .filter((r) => {
        if (orgHideForks && r.isFork) return false;
        if (orgHideArchived && r.archived) return false;
        if (!q) return true;
        return (
          r.name.toLowerCase().includes(q) ||
          (r.description ?? '').toLowerCase().includes(q) ||
          (r.language ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (orgSort === 'stars') return b.stars - a.stars;
        if (orgSort === 'name') return a.name.localeCompare(b.name);
        return new Date(b.pushedAt).getTime() - new Date(a.pushedAt).getTime();
      });
  }, [orgPickerRepos, orgFilter, orgHideForks, orgHideArchived, orgSort]);

  const handleLoadOrgSelected = () => {
    const chosen = orgPickerRepos
      .filter((r) => orgSelected.has(r.fullName.toLowerCase()))
      .map((r) => r.fullName)
      .slice(0, MAX_MULTI_REPOS);
    if (chosen.length === 0) return;
    setOrgPickerOpen(false);
    void loadRepositories(chosen, { replace: false });
  };

  const toggleExpandDir = useCallback(
    (repoFullName: string, dirPath: string) => {
      const key = makeNodeKey(repoFullName, 'dir', dirPath);
      setExpandedKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) {
          // Collapsing a folder also collapses its nested descendants cleanly
          const prefix = `${repoFullName.toLowerCase()}::dir::${dirPath ? `${dirPath}/` : ''}`;
          next.delete(key);
          for (const k of Array.from(next)) {
            if (k.startsWith(prefix)) next.delete(k);
          }
        } else {
          next.add(key);
          // Prioritize exact line counting of the newly expanded folder (exact userscript behavior!)
          const repoModel = reposByFullName.get(repoFullName.toLowerCase());
          if (repoModel && !repoModel.isDemo) {
            loaderRef.current?.enqueue(repoModel, dirPath, true);
          }
        }
        return next;
      });
    },
    [reposByFullName]
  );

  const handleNodeClick = useCallback(
    (node: AtlasGraphNode) => {
      if (node.kind === 'cluster') {
        setExpandedClusterKeys((prev) => {
          const next = new Set(prev);
          next.add(node.key);
          return next;
        });
        return;
      }
      setSelectedKey(node.key);
      if ((node.kind === 'repo' || node.kind === 'dir') && node.expandable) {
        toggleExpandDir(node.repoFullName, node.path);
      }
    },
    [toggleExpandDir]
  );

  const handleSelectAndFocus = useCallback(
    (nodeKey: string, repoFullName: string, kind: 'dir' | 'file', path: string) => {
      // Ensure parent chain is expanded if user clicked an item inside Inspector
      const repoModel = reposByFullName.get(repoFullName.toLowerCase());
      if (repoModel) {
        const parts = path ? path.split('/') : [];
        const parentsToOpen: string[] = [];
        if (kind === 'file' || parts.length > 0) {
          parentsToOpen.push('');
          for (let i = 1; i < parts.length; i += 1) {
            parentsToOpen.push(parts.slice(0, i).join('/'));
          }
        }
        if (parentsToOpen.length > 0) {
          setExpandedKeys((prev) => {
            const next = new Set(prev);
            for (const p of parentsToOpen) {
              next.add(makeNodeKey(repoFullName, 'dir', p));
            }
            return next;
          });
        }
      }
      setSelectedKey(nodeKey);
      setFocusRequest((prev) => ({ key: nodeKey, seq: (prev?.seq ?? 0) + 1 }));
    },
    [reposByFullName]
  );

  // Expand one additional level across all currently visible repos
  const handleExpandOneLevel = () => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      for (const node of graph.nodes) {
        if ((node.kind === 'repo' || node.kind === 'dir') && node.expandable && !node.expanded) {
          next.add(node.key);
          const model = reposByFullName.get(node.repoFullName.toLowerCase());
          if (model && !model.isDemo) {
            loaderRef.current?.enqueue(model, node.path, true);
          }
        }
      }
      return next;
    });
  };

  const handleCollapseAll = () => {
    setExpandedKeys(new Set());
    setExpandedClusterKeys(new Set());
    setFitSignal((n) => n + 1);
  };

  const toggleRepoVisibility = (fullName: string) => {
    const key = fullName.toLowerCase();
    setVisibleRepoKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size > 1) next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const soloRepo = (fullName: string) => {
    setVisibleRepoKeys(new Set([fullName.toLowerCase()]));
    const rootKey = makeNodeKey(fullName, 'dir', '');
    setSelectedKey(rootKey);
    setFitSignal((n) => n + 1);
  };

  const removeRepo = (fullName: string) => {
    const key = fullName.toLowerCase();
    loaderRef.current?.unregisterRepo(fullName);
    setRepos((prev) => prev.filter((r) => r.fullName.toLowerCase() !== key));
    setVisibleRepoKeys((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      for (const k of Array.from(next)) {
        if (k.startsWith(`${key}::`)) next.delete(k);
      }
      return next;
    });
  };

  const clearAllRepos = () => {
    loaderRef.current?.clearAll();
    setRepos([]);
    setVisibleRepoKeys(new Set());
    setExpandedKeys(new Set());
    setExpandedClusterKeys(new Set());
    setSelectedKey(null);
    setLanguageFilter(null);
    setSearchQuery('');
    setApiError(null);
  };

  const handleClearLocCache = () => {
    const cleared = clearLocCache();
    setLocCacheCount(0);
    setCacheNotice(`Caché de líneas vaciada (${formatExactInt(cleared)} SHAs eliminados).`);
    setTimeout(() => setCacheNotice(null), 4000);
  };

  // Quick search Enter jumps directly to first matching visible node
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return;
    const match = graph.nodes.find(
      (n) => n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q)
    );
    if (match) {
      setSelectedKey(match.key);
      setFocusRequest((prev) => ({ key: match.key, seq: (prev?.seq ?? 0) + 1 }));
    }
  };

  const hasRepos = repos.length > 0;
  const pageTitle =
    repos.length === 1
      ? repos[0].fullName
      : repos.length > 1
        ? `${repos.length} repositorios en espacio`
        : 'Tamaño de repositorios';

  const resultSig = repos.length > 0 ? repos.map((r) => r.fullName).join('|') : null;

  return (
    <div className="space-y-5">
      <QueryPanel
        mode="atlas"
        demoLabel="Probar demo (5 repos storytold)"
        onDemo={handleLoadDemoFamily}
        result={resultSig}
        title={pageTitle}
        editLabel="Añadir o cambiar repos"
        actions={
          importableRepoNames.length > 0 ? (
            <button
              type="button"
              onClick={() => void loadRepositories(importableRepoNames, { replace: false })}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300 hover:text-sky-200"
            >
              <Import className="h-3.5 w-3.5" />
              Traer {importableRepoNames.length}{' '}
              {importableRepoNames.length === 1 ? 'repo abierto' : 'repos abiertos'}
            </button>
          ) : undefined
        }
      >
        {/* Multi-Repo Loader Panel: Add single repo + Pick from Org/User + Watchlists */}
        <section className="rounded-2xl border border-zinc-800/90 bg-[#111114] p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Add individual repository (accumulates cleanly!) */}
            <form
              onSubmit={handleAddSingleSubmit}
              className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5"
            >
              <label
                htmlFor="atlas-repo-input"
                className="mb-2 block text-xs font-medium text-zinc-300"
              >
                Añadir repositorio al espacio (puedes meter varios)
              </label>
              <div className="flex gap-2">
                <input
                  id="atlas-repo-input"
                  type="text"
                  value={repoInput}
                  onChange={(e) => {
                    setRepoInput(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="owner/repo o URL de GitHub…"
                  className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={loadingRepo}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-400 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Añadir
                </button>
              </div>
            </form>

            {/* Load multiple repos from any Organization / User via Checkbox Picker */}
            <form
              onSubmit={handleSearchOrg}
              className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <label
                  htmlFor="atlas-org-input"
                  className="text-xs font-medium text-zinc-300"
                >
                  Elegir varios repos de una organización o usuario
                </label>
                {!hasToken && (
                  <button
                    type="button"
                    onClick={onOpenTokenModal}
                    className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:underline"
                  >
                    <KeyRound className="h-3 w-3" />
                    Token recomendado
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  id="atlas-org-input"
                  type="text"
                  value={orgInput}
                  onChange={(e) => {
                    setOrgInput(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Ej. storytold, vercel, tailwindlabs…"
                  className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={orgPickerLoading}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3.5 py-2 text-xs font-medium text-indigo-200 transition-colors hover:bg-indigo-500/25 disabled:opacity-50"
                >
                  {orgPickerLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Building2 className="h-3.5 w-3.5" />
                  )}
                  Elegir repos
                </button>
              </div>
            </form>
          </div>

          {/* Saved Watchlists Quick Loaders */}
          {watchlists.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-zinc-800/70 pt-3 text-[11px]">
              <span className="inline-flex items-center gap-1 text-zinc-500">
                <Bookmark className="h-3 w-3" />
                Tus listas:
              </span>
              {watchlists.map((wl) => (
                <button
                  key={wl.id}
                  type="button"
                  disabled={loadingRepo}
                  onClick={() => void loadRepositories(wl.repos, { replace: false })}
                  className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1 text-zinc-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-200 disabled:opacity-50"
                >
                  {wl.name}{' '}
                  <span className="font-mono text-[10px] text-zinc-500">({wl.repos.length})</span>
                </button>
              ))}
            </div>
          )}

          {formError && <p className="mt-2.5 text-xs text-rose-400">{formError}</p>}

          {/* Collapsible Org Multi-Repo Checkbox Selector */}
          {orgPickerOpen && (
            <div className="mt-4 rounded-xl border border-indigo-500/30 bg-zinc-950/80 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-zinc-100">
                  {orgPickerLoading
                    ? 'Listando repositorios…'
                    : `Repositorios de @${orgPickerLogin} (${filteredOrgRepos.length})`}
                </div>
                <button
                  type="button"
                  onClick={() => setOrgPickerOpen(false)}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
                >
                  Cerrar
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
              </div>

              {orgPickerLoading ? (
                <div className="flex h-28 items-center justify-center gap-2 text-xs text-indigo-300">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Consultando repositorios públicos…
                </div>
              ) : (
                <>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={orgFilter}
                        onChange={(e) => setOrgFilter(e.target.value)}
                        placeholder="Filtrar por nombre o lenguaje…"
                        className="w-44 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                      />
                      <select
                        value={orgSort}
                        onChange={(e) => setOrgSort(e.target.value as 'pushed' | 'stars' | 'name')}
                        className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
                      >
                        <option value="pushed">Último push</option>
                        <option value="stars">Más estrellas</option>
                        <option value="name">A–Z</option>
                      </select>
                      <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-zinc-300">
                        <input
                          type="checkbox"
                          checked={orgHideForks}
                          onChange={(e) => setOrgHideForks(e.target.checked)}
                          className="accent-indigo-500"
                        />
                        Sin forks
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-zinc-300">
                        <input
                          type="checkbox"
                          checked={orgHideArchived}
                          onChange={(e) => setOrgHideArchived(e.target.checked)}
                          className="accent-indigo-500"
                        />
                        Sin archivados
                      </label>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          setOrgSelected(
                            new Set(filteredOrgRepos.slice(0, 5).map((r) => r.fullName.toLowerCase()))
                          )
                        }
                        className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300 hover:border-indigo-500/40"
                      >
                        Top 5
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setOrgSelected(
                            new Set(filteredOrgRepos.slice(0, 8).map((r) => r.fullName.toLowerCase()))
                          )
                        }
                        className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-300 hover:border-indigo-500/40"
                      >
                        Top 8
                      </button>
                      <button
                        type="button"
                        onClick={() => setOrgSelected(new Set())}
                        className="rounded border border-zinc-800 px-2 py-0.5 text-zinc-400 hover:text-rose-300"
                      >
                        Limpiar
                      </button>
                    </div>
                  </div>

                  <div className="mt-2.5 grid max-h-[210px] grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredOrgRepos.map((repo) => {
                      const key = repo.fullName.toLowerCase();
                      const checked = orgSelected.has(key);
                      return (
                        <button
                          key={repo.fullName}
                          type="button"
                          onClick={() =>
                            setOrgSelected((prev) => {
                              const next = new Set(prev);
                              if (next.has(key)) next.delete(key);
                              else if (next.size < MAX_MULTI_REPOS) next.add(key);
                              return next;
                            })
                          }
                          aria-pressed={checked}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                            checked
                              ? 'border-indigo-500/60 bg-indigo-500/15 text-white'
                              : 'border-zinc-800/80 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                checked
                                  ? 'border-indigo-400 bg-indigo-500 text-white'
                                  : 'border-zinc-700 bg-zinc-950'
                              }`}
                            >
                              {checked && <Check className="h-2.5 w-2.5" />}
                            </span>
                            <span className="truncate font-mono text-[11px]">{repo.name}</span>
                          </div>
                          <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                            {repo.language ?? ''} · {formatCompactNumber(repo.stars)}★
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 pt-2.5">
                    <span className="text-[11px] text-zinc-400">
                      <strong className="font-mono text-zinc-100">{orgSelected.size}</strong> seleccionados (máx. {MAX_MULTI_REPOS} a la vez)
                    </span>
                    <button
                      type="button"
                      disabled={orgSelected.size === 0 || loadingRepo}
                      onClick={handleLoadOrgSelected}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40"
                    >
                      Cargar seleccionados ({orgSelected.size})
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </QueryPanel>

      {/* Active Tree Loading Indicator */}
      {loadingRepo && loadingLabel && (
        <div className="flex items-center gap-2.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 text-xs text-indigo-200">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
          <span>{loadingLabel}</span>
        </div>
      )}

      {/* API / Rate Limit Error Banner */}
      {apiError && (
        <RateLimitBanner
          message={apiError.message}
          isRateLimit={apiError.isRateLimit}
          resetAt={apiError.resetAt}
          onOpenTokenModal={onOpenTokenModal}
          onLoadDemo={handleLoadDemoFamily}
        />
      )}

      {/* Offline Demo Spotlight when no repos are loaded yet */}
      {!hasRepos && !loadingRepo && (
        <DemoSpotlight mode="atlas" onOpen={handleLoadDemoFamily} />
      )}

      {/* Main Interactive Multi-Repo 2D/3D Workspace */}
      {hasRepos && (
        <div className="space-y-4">
          {/* Loaded Repos Pill Strip (toggle visibility, solo, remove, inspect accuracy) */}
          <section className="rounded-2xl border border-zinc-800/90 bg-[#111114] p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span className="font-medium text-zinc-200">
                  Repositorios flotando ({visibleRepos.length}/{repos.length})
                </span>
                {repos.every((r) => r.isDemo) && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] text-indigo-300">
                    <Sparkles className="h-3 w-3" />
                    Demo offline
                  </span>
                )}
                <span className="hidden text-[11px] text-zinc-500 md:inline">
                  · Clic: ocultar/mostrar · Doble clic: aislar
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {visibleRepos.length < repos.length && (
                  <button
                    type="button"
                    onClick={() => {
                      setVisibleRepoKeys(new Set(repos.map((r) => r.fullName.toLowerCase())));
                      setFitSignal((n) => n + 1);
                    }}
                    className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25"
                  >
                    Mostrar todos ({repos.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={clearAllRepos}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 px-2.5 py-1 text-[11px] text-zinc-400 transition-colors hover:border-rose-500/35 hover:text-rose-300"
                >
                  <Trash2 className="h-3 w-3" />
                  Vaciar espacio
                </button>
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-2">
              {repos.map((repo) => {
                const key = repo.fullName.toLowerCase();
                const isVisible = visibleRepoKeys.has(key);
                const root = repo.dirs.get('');
                const isExact = (root?.pending ?? 0) === 0;
                return (
                  <div
                    key={repo.fullName}
                    className={`inline-flex items-center rounded-xl border text-xs transition-colors ${
                      isVisible
                        ? 'border-zinc-700/90 bg-zinc-950/80 text-zinc-100'
                        : 'border-zinc-800/70 bg-zinc-950/40 text-zinc-500 opacity-55'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleRepoVisibility(repo.fullName)}
                      onDoubleClick={() => soloRepo(repo.fullName)}
                      aria-pressed={isVisible}
                      className="inline-flex items-center gap-2 px-2.5 py-1.5"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{
                          backgroundColor: '#818cf8',
                          opacity: isVisible ? 1 : 0.35,
                        }}
                      />
                      <span className={`font-mono font-semibold ${!isVisible ? 'line-through' : ''}`}>
                        {repo.name}
                      </span>
                      {root && (
                        <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                          {formatDirLinesLabel(root, metric)}
                        </span>
                      )}
                      {isExact ? (
                        <CheckCircle2
                          className="h-3 w-3 text-emerald-400"
                          aria-label="100% exacto"
                        />
                      ) : (
                        <Loader2
                          className="h-3 w-3 animate-spin text-amber-300"
                          aria-label="Contando líneas exactas"
                        />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenRadiography(repo.fullName, repo.isDemo)}
                      title={`Abrir Radiografía de ${repo.fullName}`}
                      aria-label={`Abrir Radiografía de ${repo.fullName}`}
                      className="border-l border-zinc-800 px-1.5 py-1.5 text-zinc-500 hover:text-indigo-300"
                    >
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeRepo(repo.fullName)}
                      title={`Quitar ${repo.fullName}`}
                      aria-label={`Quitar ${repo.fullName}`}
                      className="border-l border-zinc-800 px-1.5 py-1.5 text-zinc-500 hover:text-rose-400"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Live Exact Line Counting Progress & Transport Bar */}
            {!repos.every((r) => r.isDemo) && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2.5 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  {globalProgress.pendingFiles === 0 ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Conteo 100% exacto ({formatExactInt(globalProgress.totalFiles)} archivos)
                    </span>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1.5 text-amber-200">
                        {!loaderStatus.paused && !loaderStatus.rateLimited ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                        )}
                        <span>
                          Conteo exacto:{' '}
                          <strong className="font-mono">
                            {formatExactInt(globalProgress.doneFiles)}/{formatExactInt(globalProgress.totalFiles)}
                          </strong>{' '}
                          ({globalProgress.pct}%)
                        </span>
                      </span>
                      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-zinc-900">
                        <div
                          className="h-full rounded-full bg-indigo-400 transition-all duration-300"
                          style={{ width: `${Math.max(4, globalProgress.pct)}%` }}
                        />
                      </div>
                    </>
                  )}

                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-zinc-500">
                    {loaderStatus.transport === 'graphql' ? (
                      <>
                        <Zap className="h-3 w-3 text-emerald-400" />
                        GraphQL lotes (~20 blobs/pt)
                      </>
                    ) : (
                      <>REST /git/blobs</>
                    )}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {globalProgress.pendingFiles > 0 && (
                    <>
                      {!hasToken && loaderStatus.unauthBudgetLeft <= 0 ? (
                        <>
                          <button
                            type="button"
                            onClick={() => loaderRef.current?.grantExtraUnauthBudget(20)}
                            className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
                          >
                            Contar +20 archivos
                          </button>
                          <button
                            type="button"
                            onClick={onOpenTokenModal}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-400"
                          >
                            <KeyRound className="h-3 w-3" />
                            Token (100% rápido)
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => loaderRef.current?.setPaused(!loaderStatus.paused)}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-200 hover:border-indigo-500/40"
                        >
                          {loaderStatus.paused ? (
                            <>
                              <Play className="h-3 w-3" />
                              Reanudar conteo
                            </>
                          ) : (
                            <>
                              <Pause className="h-3 w-3" />
                              Pausar
                            </>
                          )}
                        </button>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    onClick={handleClearLocCache}
                    title="Vacía los conteos exactos guardados por SHA en este navegador"
                    className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1 text-[11px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
                  >
                    Vaciar caché ({formatExactInt(locCacheCount)} SHAs)
                  </button>
                </div>
              </div>
            )}

            {cacheNotice && (
              <p className="mt-2 text-[11px] text-emerald-300">{cacheNotice}</p>
            )}

            {loaderStatus.rateLimited && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                <span>
                  ⚠ Límite de la API de GitHub alcanzado: los totales de líneas aún están incompletos (el tamaño en bytes sí es 100% exacto).
                </span>
                {!hasToken && (
                  <button
                    type="button"
                    onClick={onOpenTokenModal}
                    className="rounded-md bg-indigo-500 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-400"
                  >
                    Conectar GitHub Token
                  </button>
                )}
              </div>
            )}

            {globalProgress.truncatedRepos.length > 0 && (
              <div className="mt-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] px-3 py-1.5 text-[11px] text-amber-200">
                ⚠ Repositorio muy grande: GitHub devolvió el árbol truncado en{' '}
                <span className="font-mono">{globalProgress.truncatedRepos.join(', ')}</span>.
              </div>
            )}
          </section>

          {/* Visualization Control Bar: 2D/3D + Size Metric + Expand/Collapse + Search */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-zinc-800/90 bg-[#111114] px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {/* 2D vs 3D WebGL Switcher */}
              <div className="inline-flex items-center rounded-xl border border-zinc-800 bg-zinc-950/90 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setDimension('2d')}
                  aria-pressed={dimension === '2d'}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                    dimension === '2d'
                      ? 'bg-indigo-500 text-white shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Circle className="h-3.5 w-3.5" />
                  2D
                </button>
                <button
                  type="button"
                  onClick={() => setDimension('3d')}
                  aria-pressed={dimension === '3d'}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                    dimension === '3d'
                      ? 'bg-indigo-500 text-white shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Box className="h-3.5 w-3.5" />
                  3D
                </button>
              </div>

              {/* Exact Metric Selector (Lines | Non-Blank | Real Bytes) */}
              <div className="inline-flex items-center rounded-xl border border-zinc-800 bg-zinc-950/80 p-0.5 text-[11px]">
                {([
                  ['lines', 'Líneas'],
                  ['nonBlank', 'Sin vacías'],
                  ['bytes', 'Bytes'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setMetric(key)}
                    className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                      metric === key
                        ? 'bg-zinc-800 text-zinc-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleExpandOneLevel}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1.5 text-[11px] font-medium text-zinc-300 hover:border-indigo-500/40 hover:text-indigo-200"
              >
                <UnfoldVertical className="h-3.5 w-3.5" />
                Desplegar nivel
              </button>

              {expandedKeys.size > 0 && (
                <button
                  type="button"
                  onClick={handleCollapseAll}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1.5 text-[11px] font-medium text-zinc-300 hover:border-zinc-700 hover:text-white"
                >
                  <FoldVertical className="h-3.5 w-3.5" />
                  Colapsar
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowLabels((v) => !v)}
                aria-pressed={showLabels}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                  showLabels
                    ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Tag className="h-3 w-3" />
                Etiquetas
              </button>

              {dimension === '3d' && (
                <button
                  type="button"
                  onClick={() => setAutoRotate3D((v) => !v)}
                  aria-pressed={autoRotate3D}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    autoRotate3D
                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <RotateCw className="h-3 w-3" />
                  Auto-rotar
                </button>
              )}

              <button
                type="button"
                onClick={() => setFitSignal((n) => n + 1)}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1.5 text-[11px] font-medium text-zinc-300 hover:border-zinc-700 hover:text-white"
              >
                <Maximize2 className="h-3 w-3" />
                Encuadrar
              </button>
            </div>

            {/* Quick node search */}
            <div className="relative min-w-[155px] flex-1 sm:max-w-[205px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Buscar carpeta o archivo…"
                aria-label="Buscar carpeta o archivo en el mapa"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1.5 pl-8 pr-7 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {/* Main 2-Column Split: Interactive 2D/3D Canvas + Synchronized Inspector */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_330px] xl:grid-cols-[minmax(0,1fr)_365px]">
            <div>
              {dimension === '2d' ? (
                <CodeAtlas2DCanvas
                  graph={graph}
                  reposByFullName={reposByFullName}
                  metric={metric}
                  selectedKey={selectedKey}
                  languageFilter={languageFilter}
                  searchQuery={searchQuery}
                  showLabels={showLabels}
                  focusRequest={focusRequest}
                  fitSignal={fitSignal}
                  onNodeClick={handleNodeClick}
                />
              ) : (
                <Suspense
                  fallback={
                    <div className="flex h-[540px] flex-col items-center justify-center gap-2.5 rounded-2xl border border-zinc-800/90 bg-[#08080e] text-xs text-indigo-300 sm:h-[600px]">
                      <Loader2 className="h-6 w-6 animate-spin" />
                      <span>Cargando motor 3D WebGL (Three.js)…</span>
                    </div>
                  }
                >
                  <CodeAtlas3DCanvas
                    graph={graph}
                    reposByFullName={reposByFullName}
                    metric={metric}
                    selectedKey={selectedKey}
                    languageFilter={languageFilter}
                    searchQuery={searchQuery}
                    showLabels={showLabels}
                    autoRotate={autoRotate3D}
                    focusRequest={focusRequest}
                    fitSignal={fitSignal}
                    onNodeClick={handleNodeClick}
                    onFallbackTo2D={() => setDimension('2d')}
                  />
                </Suspense>
              )}

              {/* Compact Footer Status below Canvas */}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-zinc-500">
                <span>
                  Mostrando <strong className="font-mono text-zinc-300">{graph.nodes.length}</strong>{' '}
                  nodos visibles ({graph.nodes.filter((n) => n.kind === 'repo' || n.kind === 'dir').length} bolas ·{' '}
                  {graph.nodes.filter((n) => n.kind === 'file').length} archivos)
                </span>
                <span className="font-mono">
                  {formatBytes(visibleRepos.reduce((s, r) => s + (r.dirs.get('')?.size ?? 0), 0))} totales
                </span>
              </div>
            </div>

            <AtlasInspectorPanel
              visibleRepos={visibleRepos}
              selectedNode={selectedNode}
              reposByFullName={reposByFullName}
              metric={metric}
              languageFilter={languageFilter}
              onSelectLanguageFilter={setLanguageFilter}
              onToggleExpandDir={toggleExpandDir}
              onSelectAndFocus={handleSelectAndFocus}
              onFocusCurrent={(key) =>
                setFocusRequest((prev) => ({ key, seq: (prev?.seq ?? 0) + 1 }))
              }
              onCountFolderNow={(repoFullName, dirPath) => {
                const model = reposByFullName.get(repoFullName.toLowerCase());
                if (model) {
                  loaderRef.current?.setPaused(false);
                  loaderRef.current?.enqueue(model, dirPath, true);
                  setRevisionTick((n) => n + 1);
                }
              }}
              onOpenRadiography={onOpenRadiography}
            />
          </div>
        </div>
      )}
    </div>
  );
}
