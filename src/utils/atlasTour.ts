import { tr, translateLabel } from '../i18n';
import type { AtlasRepoModel, AtlasSizeMetric } from '../types/github';
import type { HeatReport } from './atlasHistory';
import {
  formatBytes,
  formatDirLinesLabel,
  formatFileLinesLabel,
  getDirMetricValue,
  getLanguageBreakdown,
  makeNodeKey,
} from './codeAtlas';

export interface AtlasTourStop {
  id: string;
  nodeKey: string;
  repoFullName: string;
  kind: 'dir' | 'file';
  path: string;
  ancestorsToExpand: string[];
  title: string;
  caption: string;
  accentColor: string;
}

function buildAncestorKeys(repoFullName: string, kind: 'dir' | 'file', path: string): string[] {
  const keys: string[] = [];
  if (kind === 'file' || path.length > 0) {
    keys.push(makeNodeKey(repoFullName, 'dir', ''));
    const parts = path.split('/').filter(Boolean);
    const limit = kind === 'file' ? parts.length - 1 : parts.length - 1;
    for (let i = 1; i <= limit; i += 1) {
      keys.push(makeNodeKey(repoFullName, 'dir', parts.slice(0, i).join('/')));
    }
  }
  return keys;
}

/**
 * Selects up to 5 high-insight guided Tour stops across visible repositories:
 * - In `Calor · 30 d` mode: focuses the hottest files/modules ranked by `commits * bytes`.
 * - In `Tamaño` mode: focuses the largest repository root + heaviest modules/subfolders
 *   with exact line/byte counts and dominant programming language.
 */
export function buildAtlasTourStops(params: {
  repos: AtlasRepoModel[];
  visibleRepoKeys: ReadonlySet<string>;
  metric: AtlasSizeMetric;
  heat?: Map<string, HeatReport>;
  maxStops?: number;
}): AtlasTourStop[] {
  const { repos, visibleRepoKeys, metric, heat, maxStops = 5 } = params;
  const activeRepos = repos.filter((r) => visibleRepoKeys.has(r.fullName.toLowerCase()));
  if (activeRepos.length === 0) return [];

  // Heat-lens Tour: spotlight the hottest active files in the last 30 days
  if (heat && heat.size > 0) {
    const hotCandidates: Array<{
      score: number;
      touches: number;
      repo: AtlasRepoModel;
      path: string;
    }> = [];
    for (const repo of activeRepos) {
      const report = heat.get(repo.fullName);
      if (!report) continue;
      for (const file of repo.files.values()) {
        const touches = report.counts.get(file.path) ?? 0;
        if (touches <= 0) continue;
        hotCandidates.push({
          score: touches * Math.max(1024, file.size),
          touches,
          repo,
          path: file.path,
        });
      }
    }
    hotCandidates.sort((a, b) => b.score - a.score);
    const stops: AtlasTourStop[] = [];
    const seen = new Set<string>();
    for (const cand of hotCandidates) {
      if (stops.length >= maxStops) break;
      const file = cand.repo.files.get(cand.path);
      if (!file) continue;
      const nodeKey = makeNodeKey(cand.repo.fullName, 'file', file.path);
      if (seen.has(nodeKey)) continue;
      seen.add(nodeKey);
      stops.push({
        id: `tour-heat-${stops.length}`,
        nodeKey,
        repoFullName: cand.repo.fullName,
        kind: 'file',
        path: file.path,
        ancestorsToExpand: buildAncestorKeys(cand.repo.fullName, 'file', file.path),
        title: `${cand.repo.name}/${file.name}`,
        caption: tr('{0} {1} en 30d · {2} · {3}', cand.touches, cand.touches === 1 ? 'commit' : 'commits', formatFileLinesLabel(file, metric), translateLabel(file.language)),
        accentColor: cand.touches >= 6 ? '#ef4444' : '#f97316',
      });
    }
    if (stops.length > 0) return stops;
  }

  // Size-lens Tour: largest repo root + top modules across depth 1..3
  const sortedRepos = [...activeRepos].sort((a, b) => {
    const va = a.dirs.get('') ? getDirMetricValue(a.dirs.get('')!, metric, true) : 0;
    const vb = b.dirs.get('') ? getDirMetricValue(b.dirs.get('')!, metric, true) : 0;
    return vb - va;
  });

  const stops: AtlasTourStop[] = [];
  const usedKeys = new Set<string>();

  // Stop 1: largest repo root overview (expanded so children are visible)
  const lead = sortedRepos[0];
  const leadRoot = lead.dirs.get('');
  if (leadRoot) {
    const leadKey = makeNodeKey(lead.fullName, 'dir', '');
    const topLang = getLanguageBreakdown(leadRoot, metric).stats[0];
    usedKeys.add(leadKey);
    stops.push({
      id: 'tour-root-0',
      nodeKey: leadKey,
      repoFullName: lead.fullName,
      kind: 'dir',
      path: '',
      ancestorsToExpand: [leadKey],
      title: lead.fullName,
      caption: `${formatDirLinesLabel(leadRoot, metric)} · ${formatBytes(leadRoot.size)}${topLang ? ` · ${translateLabel(topLang.language)} ${topLang.percentage.toFixed(0)}%` : ''}`,
      accentColor: topLang?.color ?? '#818cf8',
    });
  }

  // Remaining stops: heaviest modules (depth 1..3) across active repos
  const dirCandidates: Array<{
    val: number;
    repo: AtlasRepoModel;
    path: string;
    depth: number;
  }> = [];
  for (const repo of sortedRepos) {
    for (const dir of repo.dirs.values()) {
      if (dir.depth === 0 || dir.depth > 3 || dir.files === 0) continue;
      dirCandidates.push({
        val: getDirMetricValue(dir, metric, true),
        repo,
        path: dir.path,
        depth: dir.depth,
      });
    }
  }
  dirCandidates.sort((a, b) => b.val - a.val);

  for (const cand of dirCandidates) {
    if (stops.length >= maxStops) break;
    const dir = cand.repo.dirs.get(cand.path);
    if (!dir) continue;
    const nodeKey = makeNodeKey(cand.repo.fullName, 'dir', dir.path);
    if (usedKeys.has(nodeKey)) continue;
    // Skip redundant direct child if its parent was already picked and accounts for nearly 100%
    if (dir.parentPath) {
      const parentKey = makeNodeKey(cand.repo.fullName, 'dir', dir.parentPath);
      const parentAgg = cand.repo.dirs.get(dir.parentPath);
      if (
        usedKeys.has(parentKey) &&
        parentAgg &&
        getDirMetricValue(parentAgg, metric, true) * 0.92 <= cand.val
      ) {
        continue;
      }
    }
    usedKeys.add(nodeKey);
    const topLang = getLanguageBreakdown(dir, metric).stats[0];
    stops.push({
      id: `tour-dir-${stops.length}`,
      nodeKey,
      repoFullName: cand.repo.fullName,
      kind: 'dir',
      path: dir.path,
      ancestorsToExpand: [
        ...buildAncestorKeys(cand.repo.fullName, 'dir', dir.path),
        nodeKey,
      ],
      title: `${cand.repo.name}/${dir.path}`,
      caption: tr('{0} · {1} archivos{2}', formatDirLinesLabel(dir, metric), dir.files, topLang ? ` · ${translateLabel(topLang.language)} ${topLang.percentage.toFixed(0)}%` : ''),
      accentColor: topLang?.color ?? '#38bdf8',
    });
  }

  return stops;
}
