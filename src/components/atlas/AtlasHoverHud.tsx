import { memo } from 'react';
import type { AtlasRepoModel, AtlasSizeMetric } from '../../types/github';
import {
  formatBytes,
  formatDirLinesLabel,
  formatExactInt,
  formatFileLinesLabel,
  getDepthPalette,
  getLanguageBreakdown,
} from '../../utils/codeAtlas';
import type { AtlasGraphNode } from '../../utils/codeAtlasPhysics';

interface AtlasHoverHudProps {
  node: AtlasGraphNode | null;
  reposByFullName: Map<string, AtlasRepoModel>;
  metric: AtlasSizeMetric;
  /** Place HUD on right or left corner so it stays clear of the pointer */
  alignRight?: boolean;
}

export const AtlasHoverHud = memo(function AtlasHoverHud({
  node,
  reposByFullName,
  metric,
  alignRight = false,
}: AtlasHoverHudProps) {
  if (!node) return null;

  const repo = reposByFullName.get(node.repoFullName.toLowerCase());
  const rootAgg = repo?.dirs.get('');
  const activity = node.touches !== undefined && (
    <div className="flex items-center justify-between gap-2 text-orange-200">
      <span>{node.partialHeat ? 'En la muestra' : 'Últimos 30 días'}</span>
      <strong>{node.touches} commits</strong>
    </div>
  );

  if (node.kind === 'cluster') {
    return (
      <div
        className={`pointer-events-none absolute bottom-14 z-30 w-[265px] rounded-xl border border-zinc-700/90 bg-[#14141b]/95 p-3 text-xs shadow-2xl backdrop-blur-md ${
          alignRight ? 'right-3' : 'left-3'
        }`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-1.5">
          <span className="font-mono font-semibold text-zinc-100">{node.name}</span>
          <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-300">
            Grupo
          </span>
        </div>
        <p className="mt-2 text-[11px] text-zinc-400">
          {node.clusterCount} archivos adicionales agrupados en{' '}
          <span className="font-mono text-zinc-200">{node.clusterFolderPath || node.repoFullName}</span>.
        </p>
        <p className="mt-1.5 text-[10px] text-indigo-300">Clic para desplegarlos todos</p>
      </div>
    );
  }

  if (node.kind === 'file' && node.fileEntry) {
    const f = node.fileEntry;
    const repoTotal =
      rootAgg
        ? metric === 'bytes'
          ? rootAgg.size
          : metric === 'nonBlank'
            ? rootAgg.nonBlank
            : rootAgg.lines
        : 0;
    const fileVal =
      metric === 'bytes' ? f.size : metric === 'nonBlank' ? f.nonBlank : f.lines;
    const pctOfRepo = repoTotal > 0 && (metric === 'bytes' || f.done) ? (fileVal / repoTotal) * 100 : null;

    return (
      <div
        className={`pointer-events-none absolute bottom-14 z-30 w-[285px] rounded-xl border border-zinc-700/90 bg-[#14141b]/95 p-3 text-xs shadow-2xl backdrop-blur-md ${
          alignRight ? 'right-3' : 'left-3'
        }`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-1.5">
          <div className="min-w-0">
            <div className="truncate font-mono font-semibold text-zinc-100">{f.name}</div>
            <div className="truncate font-mono text-[10px] text-zinc-500">
              {node.repoFullName}/{f.path}
            </div>
          </div>
          <span
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium"
            style={{
              borderColor: `${f.languageColor}66`,
              backgroundColor: `${f.languageColor}22`,
              color: '#f4f4f5',
            }}
          >
            <span
              className="h-2 w-2 rounded-[2px]"
              style={{ backgroundColor: f.languageColor }}
            />
            {f.language}
          </span>
        </div>

        <div className="mt-2 space-y-1 text-[11px]">
          {activity}
          {repo?.snapshotAt == null && <>
          <div className="flex justify-between gap-3">
            <span className="text-zinc-400">Líneas exactas</span>
            <span className="font-mono font-semibold tabular-nums text-zinc-100">
              {formatFileLinesLabel(f, 'lines')}
            </span>
          </div>
          {f.done && !f.binary && !f.symlink && (
            <div className="flex justify-between gap-3">
              <span className="text-zinc-400">Sin vacías</span>
              <span className="font-mono tabular-nums text-zinc-300">
                {formatExactInt(f.nonBlank)}
              </span>
            </div>
          )}
          </>}
          <div className="flex justify-between gap-3">
            <span className="text-zinc-400">Tamaño</span>
            <span className="font-mono tabular-nums text-zinc-300">{formatBytes(f.size)}</span>
          </div>
          {pctOfRepo !== null && (
            <div className="flex justify-between gap-3">
              <span className="text-zinc-400">Peso en {repo?.name}</span>
              <span className="font-mono tabular-nums text-indigo-300">
                {pctOfRepo < 0.1 ? '<0.1%' : `${pctOfRepo.toFixed(1)}%`}
              </span>
            </div>
          )}
        </div>

        <div className="mt-2 border-t border-zinc-800/80 pt-1.5 text-[10px] text-zinc-400">
          Archivo (cuadrado/cubo) · Clic para inspeccionar
        </div>
      </div>
    );
  }

  // Repo or Folder sphere HUD
  const agg = node.dirAgg;
  if (!agg) return null;
  const depthInfo = getDepthPalette(node.depth);
  const { stats, basis } = getLanguageBreakdown(agg, metric);
  const topLangs = stats.slice(0, 4);

  return (
    <div
      className={`pointer-events-none absolute bottom-14 z-30 w-[300px] rounded-xl border border-zinc-700/90 bg-[#14141b]/95 p-3 text-xs shadow-2xl backdrop-blur-md ${
        alignRight ? 'right-3' : 'left-3'
      }`}
    >
      <div className="flex items-start justify-between gap-2 border-b border-zinc-800 pb-1.5">
        <div className="min-w-0">
          <div className="truncate font-mono font-semibold text-zinc-100">
            {node.kind === 'repo' ? node.repoFullName : node.name}
          </div>
          {node.kind === 'dir' && (
            <div className="truncate font-mono text-[10px] text-zinc-500">
              {node.repoFullName}/{node.path}
            </div>
          )}
        </div>
        <span
          className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium"
          style={{
            borderColor: `${depthInfo.color}66`,
            backgroundColor: `${depthInfo.color}20`,
            color: '#f4f4f5',
          }}
        >
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: depthInfo.color }}
          />
          {depthInfo.short}
        </span>
      </div>

      <div className="mt-2 space-y-1 text-[11px]">
        {activity}
        {repo?.snapshotAt == null && <>
        <div className="flex justify-between gap-3">
          <span className="text-zinc-400">Líneas exactas</span>
          <span className="font-mono font-semibold tabular-nums text-zinc-100">
            {formatDirLinesLabel(agg, 'lines')}
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-zinc-400">Sin vacías</span>
          <span className="font-mono tabular-nums text-zinc-300">
            {formatExactInt(agg.nonBlank)}
            {agg.pending > 0 ? '+' : ''}
          </span>
        </div>
        </>}
        <div className="flex justify-between gap-3">
          <span className="text-zinc-400">Tamaño · Archivos</span>
          <span className="font-mono tabular-nums text-zinc-300">
            {formatBytes(agg.size)} · {formatExactInt(agg.files)}
          </span>
        </div>
      </div>

      {topLangs.length > 0 && (
        <div className="mt-2.5 border-t border-zinc-800/80 pt-2">
          <div className="mb-1 flex items-center justify-between text-[10px] text-zinc-400">
            <span>Composición por lenguaje</span>
            {basis === 'bytes_while_counting' && (
              <span className="text-amber-300">por bytes (contando…)</span>
            )}
          </div>
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
            {stats.slice(0, 6).map((lang) => (
              <div
                key={lang.language}
                style={{
                  width: `${Math.max(lang.percentage, 1.5)}%`,
                  backgroundColor: lang.color,
                }}
                className="h-full border-r border-[#09090b]/80 last:border-r-0"
              />
            ))}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px]">
            {topLangs.map((lang) => (
              <span key={lang.language} className="inline-flex items-center gap-1 text-zinc-300">
                <span
                  className="h-1.5 w-1.5 rounded-[2px]"
                  style={{ backgroundColor: lang.color }}
                />
                <span>{lang.language}</span>
                <span className="font-mono text-zinc-400">{lang.percentage.toFixed(1)}%</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="mt-2 border-t border-zinc-800/80 pt-1.5 text-[10px] text-indigo-300">
        {node.expandable
          ? node.expanded
            ? 'Clic: colapsar · Arrastra para mover con su rama'
            : `Clic: desplegar (${agg.childDirs.length} carpetas · ${agg.childFiles.length} archivos) · Arrastra para mover`
          : 'Carpeta vacía · Arrastra para mover'}
      </div>
    </div>
  );
});
