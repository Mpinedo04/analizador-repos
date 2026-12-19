import { tr } from '../../../i18n';
import { useCallback, useMemo } from 'react';
import { buildDemoAtlasFamily } from '../../../data/demoAtlasData';
import {
  GitHubApiError, fetchGitHubProfileAndRepos, fetchRepoGitTree, fetchRepoSubtree,
} from '../../../services/githubApi';
import { getCachedBlobLines, getLocCacheCount } from '../../../services/storage';
import type { AtlasRepoModel } from '../../../types/github';
import {
  buildAtlasRepoModel, makeNodeKey, mergeSubtreeIntoAtlasRepo, normalizeExcludedDirsList,
  parseExcludedDirsInput,
} from '../../../utils/codeAtlas';
import { parseOrgInput, parseRepoInput } from '../../../utils/format';
import { MAX_MULTI_REPOS } from './studioTypes';
import type { StudioStateResult } from './useStudioState';
import type { StudioGraphResult } from './useStudioGraph';

export function useRepoLoading(state: StudioStateResult, model: StudioGraphResult) {
  const {
    repos, setRepos, setVisibleRepoKeys, setExpandedKeys, setExpandedClusterKeys,
    setSelectedKey, setRevisionTick, setWalkLocation, setLanguageFilter, setDepthFilter,
    setClustersOnlyFilter, setSearchQuery, setFitSignal, setPinnedCount, setAddPanelOpen,
    repoInput, setRepoInput, excludeInput, orgInput, setLoadingRepo, setLoadingLabel,
    setHydratingSubtreeLabel, setTopologyVersion, hydratingSubtreesRef, rawTreesByRepoRef,
    setFormError, setApiError, setOrgPickerOpen, setOrgPickerLoading, setOrgPickerLogin,
    orgPickerRepos, setOrgPickerRepos, orgSelected, setOrgSelected, orgFilter, orgHideForks,
    orgHideArchived, orgSort, setLocCacheCount,
  } = state;
  const { loaderRef, reposByFullName } = model;

  // Load 1 or multiple real GitHub repositories and add them to the floating space
  const loadRepositories = useCallback(
    async (
      fullNames: string[],
      options: { replace?: boolean; excludedDirs?: string[] } = {}
    ) => {
      const { replace = false, excludedDirs } = options;
      const cleanExcluded = normalizeExcludedDirsList(excludedDirs);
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
        rawTreesByRepoRef.current.clear();
        setRepos([]);
        setVisibleRepoKeys(new Set());
        setExpandedKeys(new Set());
        setExpandedClusterKeys(new Set());
        setSelectedKey(null);
        setLanguageFilter(null);
        setDepthFilter(null);
        setClustersOnlyFilter(false);
      }

      const loadedBatch: AtlasRepoModel[] = [];
      let lastError: { message: string; isRateLimit: boolean; resetAt?: number | null } | null = null;

      for (let i = 0; i < targets.length; i += 1) {
        const t = targets[i];
        setLoadingLabel(
          targets.length > 1
            ? tr('Cargando árbol {0}/{1}: {2}', i + 1, targets.length, t.fullName)
            : cleanExcluded.length > 0
              ? tr('Cargando {0} (omitiendo {1})…', t.fullName, cleanExcluded.join(', '))
              : tr('Cargando árbol de {0}…', t.fullName)
        );
        try {
          const tree = await fetchRepoGitTree(t.owner, t.repo, {
            excludedDirs: cleanExcluded,
            onProgress: (msg) => setLoadingLabel(msg),
          });
          rawTreesByRepoRef.current.set(tree.fullName.toLowerCase(), tree);
          const model = buildAtlasRepoModel(tree, getCachedBlobLines, false);
          loadedBatch.push(model);
          loaderRef.current?.unregisterRepo(model.fullName);
          loaderRef.current?.registerRepo(model);
          loaderRef.current?.enqueue(model, '', false);
        } catch (err) {
          const isRateLimit = err instanceof GitHubApiError && err.type === 'rate_limit';
          lastError = {
            message:
              err instanceof GitHubApiError
                ? err.message
                : tr('No se pudo cargar el árbol de "{0}".', t.fullName),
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
        setTopologyVersion((v) => v + 1);
        setAddPanelOpen(false);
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
    rawTreesByRepoRef.current.clear();
    const demoRepos = buildDemoAtlasFamily();
    setApiError(null);
    setAddPanelOpen(false);
    setPinnedCount(0);
    setFormError(null);
    setOrgPickerOpen(false);
    setRepos(demoRepos);
    setVisibleRepoKeys(new Set(demoRepos.map((r) => r.fullName.toLowerCase())));
    setExpandedKeys(new Set());
    setExpandedClusterKeys(new Set());
    setLanguageFilter(null);
    setDepthFilter(null);
    setClustersOnlyFilter(false);
    setWalkLocation({ kind: 'lobby' });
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
    const excludedDirs = parseExcludedDirsInput(excludeInput);
    setRepoInput('');
    void loadRepositories([parsed.fullName], { replace: false, excludedDirs });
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
            : tr('No se pudieron listar los repos de "{0}".', parsed),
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

  const hydrateSubtreeOnDemand = useCallback(
    async (repoFullName: string, dirPath: string) => {
      const model = reposByFullName.get(repoFullName.toLowerCase());
      if (!model || model.isDemo || model.snapshotAt != null) return;
      const treeSha = model.unexpandedTrees?.[dirPath];
      if (!treeSha) return;

      const dedupeKey = `${model.fullName.toLowerCase()}::${dirPath}`;
      if (hydratingSubtreesRef.current.has(dedupeKey)) return;
      hydratingSubtreesRef.current.add(dedupeKey);
      setHydratingSubtreeLabel(tr('Cargando subárbol {0}…', dirPath || model.fullName));

      try {
        const res = await fetchRepoSubtree(model.owner, model.name, dirPath, treeSha, {
          excludedDirs: model.excludedDirs,
          onProgress: (msg) => setHydratingSubtreeLabel(msg),
        });
        const stillIrreducible = res.truncated && Object.keys(res.unexpandedTrees).length === 0;
        mergeSubtreeIntoAtlasRepo(
          model,
          dirPath,
          res.entries,
          res.unexpandedTrees,
          getCachedBlobLines,
          stillIrreducible
        );
        // Keep rawTree snapshot in sync so excluding/restoring folders preserves hydrated subtrees
        const repoKey = model.fullName.toLowerCase();
        const existingRaw = rawTreesByRepoRef.current.get(repoKey);
        if (existingRaw) {
          const entryMap = new Map(existingRaw.entries.map((e) => [e.path, e]));
          for (const e of res.entries) entryMap.set(e.path, e);
          const nextRawUnexpanded: Record<string, string> = { ...(existingRaw.unexpandedTrees ?? {}) };
          delete nextRawUnexpanded[dirPath];
          for (const [k, v] of Object.entries(res.unexpandedTrees)) nextRawUnexpanded[k] = v;
          const remaining = Object.keys(nextRawUnexpanded);
          rawTreesByRepoRef.current.set(repoKey, {
            ...existingRaw,
            entries: Array.from(entryMap.values()),
            unexpandedTrees: remaining.length > 0 ? nextRawUnexpanded : undefined,
            truncated: stillIrreducible || remaining.length > 0,
          });
        }
        loaderRef.current?.enqueue(model, dirPath, true);
        setTopologyVersion((v) => v + 1);
        setRevisionTick((n) => n + 1);
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setApiError({
            message:
              err instanceof GitHubApiError
                ? err.message
                : tr('No se pudo completar la carpeta "{0}".', dirPath || model.fullName),
            isRateLimit: err instanceof GitHubApiError && err.type === 'rate_limit',
            resetAt: err instanceof GitHubApiError ? err.resetAt : null,
          });
        }
      } finally {
        hydratingSubtreesRef.current.delete(dedupeKey);
        if (hydratingSubtreesRef.current.size === 0) {
          setHydratingSubtreeLabel(null);
        }
      }
    },
    [reposByFullName]
  );

  return {
    loadRepositories, handleLoadDemoFamily, handleAddSingleSubmit, handleSearchOrg,
    filteredOrgRepos, handleLoadOrgSelected, hydrateSubtreeOnDemand,
  };
}

export type RepoLoadingResult = ReturnType<typeof useRepoLoading>;
