import { locale } from '../../../i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CodeAtlasLoader } from '../../../services/codeAtlasLoader';
import { getLocCacheCount } from '../../../services/storage';
import { makeNodeKey } from '../../../utils/codeAtlas';
import { buildVisibleAtlasGraph, getBranchExpansionState } from '../../../utils/codeAtlasPhysics';
import { useAtlasHistory, useFrameTransition } from '../useAtlasHistory';
import type { StudioStateResult } from './useStudioState';

export function useStudioGraph(state: StudioStateResult) {
  const {
    hasToken, repos, visibleRepoKeys, expandedKeys, setExpandedKeys, expandedClusterKeys,
    selectedKey, setRevisionTick, baseMetric, setFocusRequest, setFitSignal, topologyVersion,
    setLocCacheCount,
  } = state;

  const loaderRef = useRef<CodeAtlasLoader | null>(null);
  if (!loaderRef.current) {
    loaderRef.current = new CodeAtlasLoader(() => {
      setRevisionTick((n) => n + 1);
      setLocCacheCount(getLocCacheCount());
    });
  }

  useEffect(() => {
    const loader = loaderRef.current;
    // StrictMode runs cleanup before mounting effects again. Renew the
    // aborted controller so the first real repo can still count lines.
    loader?.clearAll();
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

  const selectedRepos = useMemo(
    () => repos.filter((r) => visibleRepoKeys.has(r.fullName.toLowerCase())),
    [repos, visibleRepoKeys]
  );
  const history = useAtlasHistory(selectedRepos, hasToken);
  const historical = history.date != null;
  const metric = historical ? 'bytes' : baseMetric;
  const visibleRepos = history.visible;
  const revisions = historical ? '' : visibleRepos.map((r) => r.revision).join(',');
  const reposByFullName = useMemo(
    () => new Map(visibleRepos.map((r) => [r.fullName.toLowerCase(), r])),
    [visibleRepos]
  );

  // Global exact progress counters across all loaded non-demo repos
  const globalProgress = useMemo(() => {
    let totalFiles = 0;
    let pendingFiles = 0;
    const truncatedRepos: Array<{ fullName: string; unexpandedCount: number }> = [];
    for (const r of repos) {
      const root = r.dirs.get('');
      if (!root) continue;
      totalFiles += root.files;
      pendingFiles += root.pending;
      if (r.truncated) {
        truncatedRepos.push({
          fullName: r.fullName,
          unexpandedCount: r.unexpandedTrees ? Object.keys(r.unexpandedTrees).length : 0,
        });
      }
    }
    const doneFiles = Math.max(0, totalFiles - pendingFiles);
    const pct = totalFiles > 0 ? Math.round((doneFiles / totalFiles) * 100) : 100;
    return { totalFiles, pendingFiles, doneFiles, pct, truncatedRepos };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repos, repos.map((r) => r.revision).join(','), topologyVersion]);

  // Decouple high-frequency line-count ticks from heavy 5k-node graph rebuilds while
  // keeping the header counter and Inspector 100% live:
  // - In `bytes` or historical mode, line counting never affects graph geometry at all.
  // - In `lines`/`nonBlank` mode on large expanded graphs (>300 nodes) with active streaming,
  //   coalesce visual graph refreshes to 1200ms and flush immediately on finish, pause, or expand.
  const rawGraphRevisions =
    historical ? '' : metric === 'bytes' ? `t:${topologyVersion}` : `${revisions}|t:${topologyVersion}`;
  const [graphRevisions, setGraphRevisions] = useState(rawGraphRevisions);
  const lastGraphSyncAtRef = useRef(0);
  const lastGraphNodeCountRef = useRef(0);

  useEffect(() => {
    if (rawGraphRevisions === graphRevisions) return;
    const isLargeStreaming =
      rawGraphRevisions !== '' &&
      globalProgress.pendingFiles > 0 &&
      !loaderStatus.paused &&
      (lastGraphNodeCountRef.current > 300 || expandedKeys.size > 12);

    if (!isLargeStreaming) {
      lastGraphSyncAtRef.current = performance.now();
      setGraphRevisions(rawGraphRevisions);
      return;
    }

    const elapsed = performance.now() - lastGraphSyncAtRef.current;
    const delay = Math.max(0, 1200 - elapsed);
    const timer = setTimeout(() => {
      lastGraphSyncAtRef.current = performance.now();
      setGraphRevisions(rawGraphRevisions);
    }, delay);
    return () => clearTimeout(timer);
  }, [
    rawGraphRevisions,
    graphRevisions,
    globalProgress.pendingFiles,
    loaderStatus.paused,
    expandedKeys.size,
  ]);

  const graph = useMemo(() => {
    const built = buildVisibleAtlasGraph({
      repos: visibleRepos,
      visibleRepoKeys,
      expandedKeys,
      expandedClusterKeys,
      metric,
      heat: history.heat,
      scale: historical ? history.timeline : undefined,
    });
    lastGraphNodeCountRef.current = built.nodes.length;
    return built;
  }, [
    locale,
    visibleRepos,
    graphRevisions,
    topologyVersion,
    visibleRepoKeys,
    expandedKeys,
    expandedClusterKeys,
    metric,
    history.heat,
    historical,
    history.timeline,
  ]);
  const drawing = useFrameTransition(graph, history.date);
  useEffect(() => {
    setFocusRequest(null);
    setFitSignal((n) => n + 1);
  }, [historical]);

  // Show the first level of a manageable tree on first entering playback.
  useEffect(() => {
    if (!historical) return;
    const first = visibleRepos[0];
    const root = first?.dirs.get('');
    if (root && root.childFiles.length + root.childDirs.length <= 20) {
      setExpandedKeys((prev) => new Set(prev).add(makeNodeKey(first.fullName, 'dir', '')));
    }
  }, [historical]);
  useEffect(() => {
    if (!historical) return;
    const timer = setTimeout(() => setFitSignal((n) => n + 1), 460);
    return () => clearTimeout(timer);
  }, [historical, visibleRepos.length, history.position === history.last]);

  const selectedNode = selectedKey ? graph.nodeByKey.get(selectedKey) ?? null : null;
  const selectedDirRepo =
    selectedNode && (selectedNode.kind === 'dir' || selectedNode.kind === 'repo')
      ? reposByFullName.get(selectedNode.repoFullName.toLowerCase()) ?? null
      : null;
  const selectedBranchState = useMemo(() => {
    if (!selectedDirRepo || !selectedNode || (selectedNode.kind !== 'dir' && selectedNode.kind !== 'repo')) {
      return null;
    }
    return getBranchExpansionState(selectedDirRepo, selectedNode.path, expandedKeys);
  }, [selectedDirRepo, selectedDirRepo?.revision, selectedNode, expandedKeys]);

  return {
    loaderRef, loaderStatus, selectedRepos, history, historical, metric, visibleRepos,
    revisions, reposByFullName, globalProgress, graph, drawing, selectedNode, selectedDirRepo,
    selectedBranchState,
  };
}

export type StudioGraphResult = ReturnType<typeof useStudioGraph>;
