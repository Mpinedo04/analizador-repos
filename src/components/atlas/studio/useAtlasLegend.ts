import { useCallback, useEffect, useMemo } from 'react';
import { mergeRepoLanguages } from '../../../utils/codeAtlas';
import type { StudioStateResult } from './useStudioState';
import type { StudioGraphResult } from './useStudioGraph';

export function useAtlasLegend(state: StudioStateResult, model: StudioGraphResult) {
  const {
    repos, languageFilter, setLanguageFilter, setDepthFilter, clustersOnlyFilter,
    setClustersOnlyFilter, showAllLegendTypes,
  } = state;
  const { metric, visibleRepos, revisions, graph } = model;

  const hasRepos = repos.length > 0;
  const portfolioMerged = useMemo(
    () => mergeRepoLanguages(visibleRepos, metric),
    [visibleRepos, metric, revisions]
  );

  // Surface BOTH top metric types AND prominent non-text asset types (Imágenes, Modelos 3D, HDRI, Unreal…)
  // right in the bottom legend HUD even while in Líneas mode, with an expand toggle when > 10 types exist.
  const hudTypeStats = useMemo(() => {
    const all = portfolioMerged.stats;
    if (showAllLegendTypes || all.length <= 10) return all;

    const picked: typeof all = [];
    const seen = new Set<string>();
    const add = (item: (typeof all)[number]) => {
      if (!seen.has(item.language)) {
        seen.add(item.language);
        picked.push(item);
      }
    };

    if (languageFilter) {
      const active = all.find((s) => s.language === languageFilter);
      if (active) add(active);
    }

    for (const item of all.slice(0, 6)) add(item);
    // Include major asset categories (e.g. Imágenes, Modelos 3D, HDRI, Unreal) that have >= 1.5% of files
    const majorAssets = all
      .filter((s) => !seen.has(s.language) && s.percentage === 0 && (s.filePercentage >= 1.5 || s.bytes >= 512 * 1024))
      .sort((a, b) => b.files - a.files || b.bytes - a.bytes);
    for (const item of majorAssets.slice(0, 4)) {
      if (picked.length >= 10) break;
      add(item);
    }
    for (const item of all) {
      if (picked.length >= 10) break;
      add(item);
    }
    return picked;
  }, [portfolioMerged.stats, showAllLegendTypes, languageFilter]);

  const sphereCount = useMemo(
    () => graph.nodes.filter((n) => n.kind === 'repo' || n.kind === 'dir').length,
    [graph.nodes]
  );
  const fileNodeCount = useMemo(
    () => graph.nodes.filter((n) => n.kind === 'file').length,
    [graph.nodes]
  );
  const { clusterCount, clusterHiddenTotal } = useMemo(() => {
    let count = 0;
    let hidden = 0;
    for (const n of graph.nodes) {
      if (n.kind === 'cluster') {
        count += 1;
        hidden += n.clusterCount ?? 0;
      }
    }
    return { clusterCount: count, clusterHiddenTotal: hidden };
  }, [graph.nodes]);

  // Auto-clear collapsed packs filter cleanly once the user expands the last remaining pack
  useEffect(() => {
    if (clustersOnlyFilter && clusterCount === 0) {
      setClustersOnlyFilter(false);
    }
  }, [clustersOnlyFilter, clusterCount]);

  const handleToggleClustersFilter = useCallback(() => {
    setClustersOnlyFilter((prev) => {
      const next = !prev;
      if (next) {
        setLanguageFilter(null);
        setDepthFilter(null);
      }
      return next;
    });
  }, []);
  const totalVisibleBytes = useMemo(
    () => visibleRepos.reduce((s, r) => s + (r.dirs.get('')?.size ?? 0), 0),
    [visibleRepos]
  );

  return {
    hasRepos, portfolioMerged, hudTypeStats, sphereCount, fileNodeCount, clusterCount,
    clusterHiddenTotal, handleToggleClustersFilter, totalVisibleBytes,
  };
}

export type AtlasLegendResult = ReturnType<typeof useAtlasLegend>;
