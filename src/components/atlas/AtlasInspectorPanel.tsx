import { tr, translateLabel, locale } from '../../i18n';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  ChevronsDown,
  ExternalLink,
  EyeOff,
  FileCode2,
  FilterX,
  Focus,
  FoldVertical,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Radar,
  RotateCcw,
  UnfoldVertical,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  AtlasDirAgg,
  AtlasFileEntry,
  AtlasRepoModel,
  AtlasSizeMetric,
} from '../../types/github';
import {
  ancestors,
  formatBytes,
  formatDirLinesLabel,
  formatExactInt,
  formatFileLinesLabel,
  getDepthPalette,
  getDirMetricValue,
  getFileMetricValue,
  getLanguageBreakdown,
  isPreviewableImagePath,
  isSvgPath,
  makeNodeKey,
  type AtlasBreakdownBasis,
  type mergeRepoLanguages,
} from '../../utils/codeAtlas';
import {
  getBranchExpansionState,
  type AtlasGraphNode,
} from '../../utils/codeAtlasPhysics';

interface AtlasInspectorPanelProps {
  visibleRepos: AtlasRepoModel[];
  portfolioMerged: ReturnType<typeof mergeRepoLanguages>;
  selectedNode: AtlasGraphNode | null;
  reposByFullName: Map<string, AtlasRepoModel>;
  expandedKeys: ReadonlySet<string>;
  metric: AtlasSizeMetric;
  languageFilter: string | null;
  onSelectLanguageFilter: (lang: string | null) => void;
  onExpandBranchOneLevel: (repoFullName: string, dirPath: string) => void;
  onExpandBranchAll: (repoFullName: string, dirPath: string) => void;
  onCollapseBranch: (repoFullName: string, dirPath: string) => void;
  onSelectAndFocus: (nodeKey: string, repoFullName: string, kind: 'dir' | 'file', path: string) => void;
  onFocusCurrent: (nodeKey: string) => void;
  onCountFolderNow: (repoFullName: string, dirPath: string) => void;
  onOpenRadiography: (fullName: string, fromDemo?: boolean) => void;
  onOpenFileCode?: (repo: AtlasRepoModel, file: AtlasFileEntry) => void;
  onHydrateSubtree?: (repoFullName: string, dirPath: string) => void;
  onExcludeFolder?: (repoFullName: string, dirPath: string) => void;
  onRestoreExcludedFolder?: (repoFullName: string, dirPattern: string | null) => void;
}

type ChildSortKey = 'metric' | 'bytes' | 'name';

export function AtlasInspectorPanel({
  visibleRepos,
  portfolioMerged,
  selectedNode,
  reposByFullName,
  expandedKeys,
  metric,
  languageFilter,
  onSelectLanguageFilter,
  onExpandBranchOneLevel,
  onExpandBranchAll,
  onCollapseBranch,
  onSelectAndFocus,
  onFocusCurrent,
  onCountFolderNow,
  onOpenRadiography,
  onOpenFileCode,
  onHydrateSubtree,
  onExcludeFolder,
  onRestoreExcludedFolder,
}: AtlasInspectorPanelProps) {
  const [childSort, setChildSort] = useState<ChildSortKey>('metric');

  // The loader updates roots in place. Read the current values for all (at most 12) repos.
  const rows = visibleRepos
    .map((repo) => {
      const root = repo.dirs.get('');
      const val = root ? getDirMetricValue(root, metric, false) : 0;
      return { repo, root, val, pending: root?.pending ?? 0 };
    })
    .sort((a, b) => b.val - a.val);
  const total = rows.reduce((sum, row) => sum + row.val, 0);

  const activeRepo = selectedNode
    ? reposByFullName.get(selectedNode.repoFullName.toLowerCase()) ?? visibleRepos[0] ?? null
    : visibleRepos[0] ?? null;

  const activeDirAgg: AtlasDirAgg | null =
    selectedNode?.kind === 'repo' || selectedNode?.kind === 'dir'
      ? selectedNode.dirAgg ?? activeRepo?.dirs.get(selectedNode.path) ?? null
      : selectedNode?.kind === 'file' && selectedNode.fileEntry && activeRepo
        ? activeRepo.dirs.get(selectedNode.fileEntry.dir) ?? null
        : activeRepo?.dirs.get('') ?? null;

  const activeFile: AtlasFileEntry | null =
    selectedNode?.kind === 'file' ? selectedNode.fileEntry ?? null : null;

  const branchState = useMemo(() => {
    if (!activeRepo || !activeDirAgg || activeFile) {
      return { isExpanded: false, canExpandMore: false, remainingDirsCount: 0, hasMoreThanCap: false };
    }
    return getBranchExpansionState(activeRepo, activeDirAgg.path, expandedKeys);
  }, [activeRepo, activeRepo?.revision, activeDirAgg, activeFile, expandedKeys]);

  const activeBreakdown = useMemo(() => {
    if (!activeDirAgg) {
      return {
        stats: [],
        basis: metric as AtlasBreakdownBasis,
      };
    }
    return getLanguageBreakdown(activeDirAgg, metric);
  }, [activeDirAgg, activeRepo?.revision, metric]);

  const childItems = useMemo(() => {
    if (!activeRepo || !activeDirAgg) return [];
    const dirRows = activeDirAgg.childDirs
      .map((p) => activeRepo.dirs.get(p))
      .filter((d): d is AtlasDirAgg => Boolean(d))
      .map((d) => {
        const isPartialSubtree = Boolean(activeRepo.unexpandedTrees?.[d.path]);
        return {
          kind: 'dir' as const,
          key: makeNodeKey(activeRepo.fullName, 'dir', d.path),
          path: d.path,
          name: d.name,
          depth: d.depth,
          color: getDepthPalette(d.depth).color,
          metricVal: getDirMetricValue(d, metric, false),
          bytes: d.size,
          label: isPartialSubtree && d.files === 0 ? tr('Bajo demanda') : formatDirLinesLabel(d, metric),
          sub: isPartialSubtree
            ? d.files > 0
              ? tr('{0} arch. · parcial (clic para completar)', formatExactInt(d.files))
              : tr('Subárbol pendiente · clic para cargar')
            : tr('{0} arch. · {1}', formatExactInt(d.files), formatBytes(d.size)),
          pending: d.pending,
        };
      });

    const fileRows = activeDirAgg.childFiles
      .map((p) => activeRepo.files.get(p))
      .filter((f): f is AtlasFileEntry => Boolean(f))
      .map((f) => ({
        kind: 'file' as const,
        key: makeNodeKey(activeRepo.fullName, 'file', f.path),
        path: f.path,
        name: f.name,
        depth: f.depth,
        color: f.languageColor,
        metricVal: getFileMetricValue(f, metric, false),
        bytes: f.size,
        label: formatFileLinesLabel(f, metric),
        sub: `${translateLabel(f.language)} · ${formatBytes(f.size)}`,
        pending: f.done ? 0 : 1,
      }));

    const all = [...dirRows, ...fileRows];
    all.sort((a, b) => {
      if (childSort === 'name') {
        if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
        return a.name.localeCompare(b.name);
      }
      if (childSort === 'bytes') return b.bytes - a.bytes;
      if (b.metricVal !== a.metricVal) return b.metricVal - a.metricVal;
      return b.bytes - a.bytes;
    });
    return all;
  }, [locale, activeRepo, activeRepo?.revision, activeDirAgg, metric, childSort]);

  const breadcrumbPaths = useMemo(() => {
    if (!activeRepo) return [];
    if (activeFile) {
      return ancestors(activeFile.path);
    }
    if (activeDirAgg) {
      return activeDirAgg.path ? [...ancestors(activeDirAgg.path), activeDirAgg.path] : [''];
    }
    return [''];
  }, [activeRepo, activeFile, activeDirAgg]);

  const historical = activeRepo?.snapshotAt != null;
  const githubUrl = activeRepo
    ? activeFile
      ? `https://github.com/${activeRepo.fullName}/blob/${encodeURIComponent(activeRepo.ref)}/${activeFile.path}`
      : activeDirAgg?.path
        ? `https://github.com/${activeRepo.fullName}/tree/${encodeURIComponent(activeRepo.ref)}/${activeDirAgg.path}`
        : historical ? `https://github.com/${activeRepo.fullName}/tree/${activeRepo.ref}`
        : `https://github.com/${activeRepo.fullName}`
    : null;

  return (
    <div className="divide-y divide-zinc-800/80">
      {/* Multi-repo comparative breakdown when >= 2 repos are floating together */}
      {rows.length >= 2 && (
        <section className="p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
              {tr('Comparativa (')}{rows.length} repos)
            </h3>
            <span className="font-mono text-[11px] text-zinc-400">
              Total:{' '}
              <strong className="text-zinc-100">
                {metric === 'bytes'
                  ? formatBytes(portfolioMerged.totalBytes)
                  : metric === 'files'
                    ? tr('{0} archivos', formatExactInt(portfolioMerged.totalFiles))
                    : metric === 'nonBlank'
                      ? tr('{0} sin vacías', formatExactInt(portfolioMerged.totalNonBlank))
                      : tr('{0} líneas', formatExactInt(portfolioMerged.totalLines))}
              </strong>
              {metric !== 'bytes' && metric !== 'files' && portfolioMerged.totalPending > 0 ? '+' : ''}
            </span>
          </div>

          <div className="mt-2.5 space-y-1.5">
            {rows.map(({ repo, root, val, pending }) => {
              const pct = total > 0 ? (val / total) * 100 : 0;
              const rootKey = makeNodeKey(repo.fullName, 'dir', '');
              const isSelected = selectedNode?.key === rootKey;
              return (
                <button
                  key={repo.fullName}
                  type="button"
                  onClick={() => onSelectAndFocus(rootKey, repo.fullName, 'dir', '')}
                  className={`block w-full rounded-xl border px-2.5 py-2 text-left transition-colors ${
                    isSelected
                      ? 'border-indigo-500/60 bg-indigo-500/10'
                      : 'border-zinc-800/80 bg-zinc-950/60 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-mono font-semibold text-zinc-100">
                      {repo.name}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-300">
                      {root ? formatDirLinesLabel(root, metric) : '0'} ·{' '}
                      <strong className="text-indigo-300">{pct.toFixed(1)}%</strong>
                    </span>
                  </div>
                  <div className="mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
                    <div
                      className="h-full rounded-full bg-indigo-400 transition-all duration-300"
                      style={{ width: `${Math.max(pct, 1.5)}%` }}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-zinc-500">
                    <span>
                      {formatExactInt(root?.files ?? 0)} {tr('archivos ·')} {formatBytes(root?.size ?? 0)}
                    </span>
                    {repo.snapshotAt != null ? (
                      <span className="text-indigo-300">{new Date(repo.snapshotAt).toLocaleDateString(locale, { timeZone: 'UTC' })}</span>
                    ) : pending === 0 ? (
                      <span className="text-emerald-400">{tr('✓ 100% exacto')}</span>
                    ) : (
                      <span className="text-amber-300">{tr('contando… faltan')} {pending}</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Detailed Selected Node Inspector */}
      {activeRepo && (activeFile || activeDirAgg) && (
        <section className="p-3.5">
          {/* Breadcrumbs */}
          <nav
            aria-label={tr('Ruta en el repositorio')}
            className="flex flex-wrap items-center gap-1 font-mono text-[11px] text-zinc-400"
          >
            {breadcrumbPaths.map((dirPath, idx) => {
              const label = idx === 0 ? activeRepo.fullName : dirPath.split('/').pop() ?? dirPath;
              const key = makeNodeKey(activeRepo.fullName, 'dir', dirPath);
              const isCurrent = !activeFile && activeDirAgg?.path === dirPath;
              return (
                <span key={`${activeRepo.fullName}-${dirPath}`} className="inline-flex items-center gap-1">
                  {idx > 0 && <ChevronRight className="h-3 w-3 text-zinc-600" />}
                  <button
                    type="button"
                    onClick={() => onSelectAndFocus(key, activeRepo.fullName, 'dir', dirPath)}
                    className={`rounded px-1 py-0.5 transition-colors hover:bg-zinc-800 hover:text-zinc-100 ${
                      isCurrent ? 'font-semibold text-indigo-300' : 'text-zinc-400'
                    }`}
                  >
                    {label}
                  </button>
                </span>
              );
            })}
            {activeFile && (
              <span className="inline-flex items-center gap-1">
                <ChevronRight className="h-3 w-3 text-zinc-600" />
                <span className="font-semibold text-zinc-100">{activeFile.name}</span>
              </span>
            )}
          </nav>

          {/* Header + Quick Actions */}
          <div className="mt-3 flex flex-wrap items-start justify-between gap-2.5 border-b border-zinc-800/80 pb-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {activeFile ? (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      borderColor: `${activeFile.languageColor}66`,
                      backgroundColor: `${activeFile.languageColor}20`,
                      color: '#f4f4f5',
                    }}
                  >
                    <span
                      className="h-2 w-2 rounded-[2px]"
                      style={{ backgroundColor: activeFile.languageColor }}
                    />
                    {translateLabel(activeFile.language)}
                  </span>
                ) : (
                  activeDirAgg && (
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium"
                      style={{
                        borderColor: `${getDepthPalette(activeDirAgg.depth).color}66`,
                        backgroundColor: `${getDepthPalette(activeDirAgg.depth).color}20`,
                        color: '#f4f4f5',
                      }}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: getDepthPalette(activeDirAgg.depth).color }}
                      />
                      {getDepthPalette(activeDirAgg.depth).label}
                    </span>
                  )
                )}

                {!historical && !activeFile && activeDirAgg && (
                  activeRepo.unexpandedTrees?.[activeDirAgg.path] ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-200">
                      {tr('Subárbol parcial')}
                    </span>
                  ) : activeDirAgg.pending === 0 ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      {tr('100% exacto')}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-200">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      {tr('Faltan')} {formatExactInt(activeDirAgg.pending)} {tr('archivos')}
                    </span>
                  )
                )}
              </div>
              <h3 className="mt-1.5 truncate font-mono text-sm font-semibold text-zinc-100">
                {activeFile ? activeFile.name : activeDirAgg?.path || activeRepo.fullName}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {activeFile && onOpenFileCode && (
                <button
                  type="button"
                  onClick={() => onOpenFileCode(activeRepo, activeFile)}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/50 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-100 transition-colors hover:bg-indigo-500/30 hover:text-white"
                >
                  {!activeFile.symlink && isPreviewableImagePath(activeFile.path) ? (
                    <ImageIcon className="h-3 w-3" />
                  ) : (
                    <FileCode2 className="h-3 w-3" />
                  )}
                  {!activeFile.symlink && isSvgPath(activeFile.path)
                    ? tr('Ver SVG')
                    : !activeFile.symlink && isPreviewableImagePath(activeFile.path)
                      ? tr('Ver imagen')
                      : tr('Ver código')}
                </button>
              )}
              {selectedNode && (
                <button
                  type="button"
                  onClick={() => onFocusCurrent(selectedNode.key)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-indigo-500/40 hover:text-indigo-200"
                >
                  <Focus className="h-3 w-3" />
                  {tr('Centrar')}
                </button>
              )}
              {!activeFile && activeDirAgg && branchState.canExpandMore && (
                <button
                  type="button"
                  onClick={() => onExpandBranchOneLevel(activeRepo.fullName, activeDirAgg.path)}
                  title={
                    branchState.isExpanded
                      ? tr('Desplegar +1 nivel dentro de {0} sin tocar el resto del repo ({1}{2} subcarpetas disponibles)', activeDirAgg.name, branchState.remainingDirsCount, branchState.hasMoreThanCap ? '+' : '')
                      : tr('Desplegar {0}', activeDirAgg.name)
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25"
                >
                  <UnfoldVertical className="h-3 w-3" />
                  {branchState.isExpanded ? tr('Desplegar +1') : tr('Desplegar')}
                </button>
              )}
              {!activeFile && activeDirAgg && branchState.remainingDirsCount > 1 && (
                <button
                  type="button"
                  onClick={() => onExpandBranchAll(activeRepo.fullName, activeDirAgg.path)}
                  title={tr('Desplegar toda la ramificación dentro de {0} sin desplegar otras carpetas de su nivel', activeDirAgg.name)}
                  className="inline-flex items-center gap-1 rounded-lg border border-violet-500/40 bg-violet-500/15 px-2.5 py-1 text-[11px] font-medium text-violet-200 hover:bg-violet-500/25"
                >
                  <ChevronsDown className="h-3 w-3" />
                  {tr('Toda la rama')}
                </button>
              )}
              {!activeFile && activeDirAgg && branchState.isExpanded && (
                <button
                  type="button"
                  onClick={() => onCollapseBranch(activeRepo.fullName, activeDirAgg.path)}
                  title={tr('Colapsar {0} y todas sus subcarpetas', activeDirAgg.name)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700/90 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-zinc-600 hover:text-white"
                >
                  <FoldVertical className="h-3 w-3" />
                  {tr('Colapsar')}
                </button>
              )}
              {!activeFile &&
                activeDirAgg &&
                activeDirAgg.depth >= 1 &&
                onExcludeFolder &&
                !historical && (
                <button
                  type="button"
                  onClick={() => onExcludeFolder(activeRepo.fullName, activeDirAgg.path)}
                  title={tr('Omitir "{0}" y todo su contenido de este análisis', activeDirAgg.path)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-200 hover:border-rose-400/55 hover:bg-rose-500/20"
                >
                  <EyeOff className="h-3 w-3" />
                  {tr('Omitir carpeta')}
                </button>
              )}
              {!activeFile &&
                activeDirAgg &&
                activeRepo.unexpandedTrees?.[activeDirAgg.path] &&
                onHydrateSubtree &&
                !activeRepo.isDemo &&
                !historical && (
                <button
                  type="button"
                  onClick={() => onHydrateSubtree(activeRepo.fullName, activeDirAgg.path)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25"
                >
                  {tr('Completar carpeta')}
                </button>
              )}
              {!activeFile && activeDirAgg && activeDirAgg.pending > 0 && !activeRepo.isDemo && !historical && (
                <button
                  type="button"
                  onClick={() => onCountFolderNow(activeRepo.fullName, activeDirAgg.path)}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
                >
                  {tr('Priorizar conteo')}
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenRadiography(activeRepo.fullName, activeRepo.isDemo)}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:border-indigo-500/40 hover:text-indigo-200"
              >
                <Radar className="h-3 w-3" />
                {tr('Radiografía')}
                <ArrowUpRight className="h-3 w-3" />
              </button>
              {githubUrl && !activeRepo.isDemo && (
                <a
                  href={githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:border-zinc-700 hover:text-white"
                >
                  GitHub
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>

          {/* Excluded Folders Strip for Active Repo */}
          {!historical && activeRepo.excludedDirs && activeRepo.excludedDirs.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-rose-500/25 bg-rose-500/5 px-2.5 py-2 text-[10px]">
              <span className="inline-flex items-center gap-1 font-medium text-rose-200">
                <EyeOff className="h-3 w-3 text-rose-400" />
                {tr('Omitidas:')}
              </span>
              {activeRepo.excludedDirs.map((pat) => (
                <span
                  key={pat}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-zinc-950/80 px-1.5 py-0.5 font-mono text-rose-100"
                >
                  {pat}
                  {onRestoreExcludedFolder && (
                    <button
                      type="button"
                      onClick={() => onRestoreExcludedFolder(activeRepo.fullName, pat)}
                      title={tr('Volver a incluir "{0}"', pat)}
                      aria-label={tr('Restaurar carpeta {0}', pat)}
                      className="rounded text-rose-300 hover:bg-rose-500/20 hover:text-white"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  )}
                </span>
              ))}
              {activeRepo.excludedDirs.length > 1 && onRestoreExcludedFolder && (
                <button
                  type="button"
                  onClick={() => onRestoreExcludedFolder(activeRepo.fullName, null)}
                  className="ml-auto inline-flex items-center gap-0.5 text-rose-300 hover:text-white hover:underline"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  {tr('Restaurar todas')}
                </button>
              )}
            </div>
          )}

          {/* Exact Metrics Grid */}
          {selectedNode?.touches !== undefined && (
            <p className="mt-3 text-xs text-orange-200">
              {selectedNode.touches} commits {selectedNode.partialHeat ? tr('en la muestra') : tr('en 30 días')}
            </p>
          )}
          {historical ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-1 font-mono text-[11px] text-indigo-200">
              <span>{formatBytes(activeFile?.size ?? activeDirAgg?.size ?? 0)}
                {!activeFile && ` · ${activeDirAgg?.files} ${activeDirAgg?.files === 1 ? tr('archivo') : tr('archivos')}`}</span>
              <span title={tr('Última versión de la muestra hasta esta fecha')}>
                {new Date(activeRepo.snapshotAt!).toLocaleDateString(locale, { timeZone: 'UTC' })} · {activeRepo.ref.slice(0, 7)}
              </span>
            </div>
          ) : activeFile ? (
            <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5">
                <div className="text-[10px] text-zinc-500">{tr('Líneas totales')}</div>
                <div className="mt-1 font-semibold text-zinc-100">
                  {formatFileLinesLabel(activeFile, 'lines')}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5">
                <div className="text-[10px] text-zinc-500">{tr('Sin vacías')}</div>
                <div className="mt-1 font-semibold text-zinc-200">
                  {activeFile.done && !activeFile.binary && !activeFile.symlink
                    ? formatExactInt(activeFile.nonBlank)
                    : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5">
                <div className="text-[10px] text-zinc-500">{tr('Tamaño')}</div>
                <div className="mt-1 font-semibold text-zinc-200">
                  {formatBytes(activeFile.size)}
                </div>
              </div>
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5">
                <div className="text-[10px] text-zinc-500">Blob SHA</div>
                <div className="mt-1 font-semibold text-zinc-400">
                  {activeFile.sha.slice(0, 8)}
                </div>
              </div>
            </div>
          ) : (
            activeDirAgg && (
              <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
                <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5">
                  <div className="text-[10px] text-zinc-500">{tr('Líneas exactas')}</div>
                  <div className="mt-1 font-semibold text-zinc-100">
                    {formatExactInt(activeDirAgg.lines)}
                    {activeDirAgg.pending > 0 ? '+' : ''}
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5">
                  <div className="text-[10px] text-zinc-500">{tr('Sin vacías')}</div>
                  <div className="mt-1 font-semibold text-zinc-200">
                    {formatExactInt(activeDirAgg.nonBlank)}
                    {activeDirAgg.pending > 0 ? '+' : ''}
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5">
                  <div className="text-[10px] text-zinc-500">{tr('Tamaño real')}</div>
                  <div className="mt-1 font-semibold text-zinc-200">
                    {formatBytes(activeDirAgg.size)}
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5">
                  <div className="text-[10px] text-zinc-500">{tr('Archivos')}</div>
                  <div className="mt-1 font-semibold text-zinc-200">
                    {formatExactInt(activeDirAgg.files)}
                    <span className="ml-1 text-[10px] font-normal text-zinc-500">
                      ({formatExactInt(activeDirAgg.textFiles)} txt)
                    </span>
                  </div>
                </div>
              </div>
            )
          )}

          {/* Language Breakdown Bar + Interactive Filter */}
          {activeDirAgg && activeBreakdown.stats.length > 0 && (
            <div className="mt-4">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-zinc-300">
                  {tr('Reparto por tipo en')}{' '}
                  <span className="font-mono text-zinc-100">
                    {activeDirAgg.path || activeRepo.name}
                  </span>
                </span>
                <div className="flex items-center gap-2">
                  {activeBreakdown.basis === 'bytes_while_counting' && (
                    <span className="text-[10px] text-amber-300">
                      {tr('Mostrando % por bytes mientras llegan líneas exactas')}
                    </span>
                  )}
                  {activeBreakdown.basis === 'bytes_no_text' && (
                    <span className="text-[10px] text-teal-300">
                      {tr('Por bytes (carpeta de recursos)')}
                    </span>
                  )}
                  {activeBreakdown.basis === 'files' && (
                    <span className="text-[10px] text-indigo-300">
                      {tr('% sobre')} {formatExactInt(activeDirAgg.files)} {tr('archivos')}
                    </span>
                  )}
                  {languageFilter && (
                    <button
                      type="button"
                      onClick={() => onSelectLanguageFilter(null)}
                      className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-200 hover:bg-indigo-500/25"
                    >
                      <FilterX className="h-3 w-3" />
                      {tr('Quitar filtro (')}{translateLabel(languageFilter)})
                    </button>
                  )}
                </div>
              </div>

              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-zinc-900 ring-1 ring-inset ring-zinc-800">
                {activeBreakdown.stats
                  .filter((lang) => lang.percentage > 0)
                  .map((lang) => {
                    const isActive = languageFilter === lang.language;
                    const dimmed = Boolean(languageFilter) && !isActive;
                    return (
                      <button
                        key={lang.language}
                        type="button"
                        onClick={() =>
                          onSelectLanguageFilter(isActive ? null : lang.language)
                        }
                        title={tr('{0}: {1}% · {2} archivos ({3}%) · {4}{5} · Clic para resaltar en el mapa', translateLabel(lang.language), lang.percentage.toFixed(1), lang.files, lang.filePercentage.toFixed(1), formatBytes(lang.bytes), !historical && lang.lines > 0 ? tr(' · {0} líneas', formatExactInt(lang.lines)) : '')}
                        style={{
                          width: `${Math.max(lang.percentage, 1.2)}%`,
                          backgroundColor: lang.color,
                        }}
                        className={`h-full border-r border-[#09090b]/80 transition-opacity last:border-r-0 ${
                          dimmed ? 'opacity-25 hover:opacity-70' : 'hover:brightness-110'
                        }`}
                      />
                    );
                  })}
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5">
                {activeBreakdown.stats.map((lang) => {
                  const isActive = languageFilter === lang.language;
                  const pctText =
                    metric === 'files'
                      ? `${lang.percentage.toFixed(1)}%`
                      : lang.percentage > 0
                        ? `${lang.percentage.toFixed(1)}%`
                        : tr('{0}% arch.', lang.filePercentage.toFixed(1));
                  const detailText =
                    metric === 'bytes'
                      ? tr('{0} · {1}% arch.', formatBytes(lang.bytes), lang.filePercentage.toFixed(1))
                      : metric === 'files'
                        ? tr('{0} arch. · {1}', formatExactInt(lang.files), formatBytes(lang.bytes))
                        : lang.lines > 0
                          ? formatExactInt(metric === 'nonBlank' ? lang.nonBlank : lang.lines)
                          : tr('{0} arch. · {1}', formatExactInt(lang.files), formatBytes(lang.bytes));
                  return (
                    <button
                      key={`pill-${translateLabel(lang.language)}`}
                      type="button"
                      onClick={() =>
                        onSelectLanguageFilter(isActive ? null : lang.language)
                      }
                      style={{
                        borderColor: isActive ? lang.color : undefined,
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] transition-colors ${
                        isActive
                          ? 'bg-zinc-900 text-white'
                          : 'border-zinc-800/80 bg-zinc-950/60 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-[2px]"
                        style={{ backgroundColor: lang.color }}
                      />
                      <span>{translateLabel(lang.language)}</span>
                      <span className="font-mono font-semibold tabular-nums text-zinc-100">
                        {pctText}
                      </span>
                      <span className="font-mono text-[10px] text-zinc-500">
                        ({detailText})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Direct Children Explorer Table */}
          {activeDirAgg && childItems.length > 0 && (
            <div className="mt-4 border-t border-zinc-800/80 pt-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-zinc-300">
                  {tr('Contenido directo (')}{childItems.length})
                </span>
                <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5 text-[10px]">
                  {([
                    ['metric', metric === 'bytes' ? 'Bytes' : metric === 'files' ? tr('Archivos') : tr('Líneas')],
                    ['bytes', tr('Tamaño')],
                    ['name', 'A–Z'],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setChildSort(key)}
                      className={`rounded px-2 py-0.5 font-medium transition-colors ${
                        childSort === key
                          ? 'bg-zinc-800 text-zinc-100'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="max-h-[220px] space-y-1 overflow-y-auto pr-1">
                {childItems.map((item) => {
                  const isSel = selectedNode?.key === item.key;
                  return (
                    <div key={item.key} className="group flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (item.kind === 'dir' && !expandedKeys.has(item.key)) {
                            onExpandBranchOneLevel(activeRepo.fullName, item.path);
                          }
                          onSelectAndFocus(item.key, activeRepo.fullName, item.kind, item.path);
                        }}
                        onDoubleClick={() => {
                          if (item.kind === 'file' && onOpenFileCode) {
                            const f = activeRepo.files.get(item.path);
                            if (f) onOpenFileCode(activeRepo, f);
                          }
                        }}
                        className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                          isSel
                            ? 'border-indigo-500/50 bg-indigo-500/12 text-white'
                            : 'border-transparent bg-zinc-950/50 text-zinc-300 hover:border-zinc-800 hover:bg-zinc-900/70'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          {item.kind === 'dir' ? (
                            <span
                              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
                              style={{ backgroundColor: `${item.color}28`, color: item.color }}
                            >
                              {isSel ? <FolderOpen className="h-2.5 w-2.5" /> : <Folder className="h-2.5 w-2.5" />}
                            </span>
                          ) : (
                            <span
                              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px]"
                              style={{ backgroundColor: `${item.color}28`, color: item.color }}
                            >
                              {isPreviewableImagePath(item.path) ? (
                                <ImageIcon className="h-2.5 w-2.5" />
                              ) : (
                                <FileCode2 className="h-2.5 w-2.5" />
                              )}
                            </span>
                          )}
                          <span className="truncate font-mono text-[11px]">{item.name}</span>
                        </div>

                        <div className="shrink-0 text-right font-mono text-[10px] tabular-nums">
                          <div className="font-semibold text-zinc-200">{item.label}</div>
                          <div className="text-zinc-500">{item.sub}</div>
                        </div>
                      </button>

                      {item.kind === 'dir' && onExcludeFolder && !historical && (
                        <button
                          type="button"
                          onClick={() => onExcludeFolder(activeRepo.fullName, item.path)}
                          title={tr('Omitir "{0}" y todo su contenido', item.path)}
                          aria-label={tr('Omitir carpeta {0}', item.name)}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-transparent text-zinc-500 opacity-70 transition-colors hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-200 group-hover:opacity-100"
                        >
                          <EyeOff className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
