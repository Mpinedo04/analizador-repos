import { tr, translateLabel } from '../../i18n';
import { memo, useEffect, useState } from 'react';
import type { AtlasFileEntry, AtlasRepoModel, AtlasSizeMetric } from '../../types/github';
import {
  fetchAtlasFileCode,
  fetchAtlasFileImage,
  getCachedAtlasFileCode,
  getCachedAtlasFileImage,
  type AtlasCodeFetchResult,
  type AtlasImageFetchResult,
} from '../../services/atlasCodeFetcher';
import {
  formatBytes,
  formatDirLinesLabel,
  formatExactInt,
  formatFileLinesLabel,
  getDepthPalette,
  getLanguageBreakdown,
  isPreviewableImagePath,
  isSvgPath,
} from '../../utils/codeAtlas';
import { TOKEN_COLOR_CLASS, tokenizeCodeLine } from '../../utils/codeHighlight';
import type { AtlasGraphNode } from '../../utils/codeAtlasPhysics';

interface AtlasHoverHudProps {
  node: AtlasGraphNode | null;
  reposByFullName: Map<string, AtlasRepoModel>;
  metric: AtlasSizeMetric;
  /** Place HUD on right or left corner so it stays clear of the pointer */
  alignRight?: boolean;
}

const PREVIEW_MAX_LINES = 11;
const HOVER_FETCH_DEBOUNCE_MS = 190;

const THUMB_CHECKER_STYLE = {
  backgroundImage:
    'linear-gradient(45deg, rgba(255,255,255,0.06) 25%, transparent 25%), ' +
    'linear-gradient(-45deg, rgba(255,255,255,0.06) 25%, transparent 25%), ' +
    'linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.06) 75%), ' +
    'linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.06) 75%)',
  backgroundSize: '14px 14px',
  backgroundPosition: '0 0, 0 7px, 7px -7px, -7px 0px',
  backgroundColor: '#101018',
} as const;

function FileImagePeek({ repo, file }: { repo: AtlasRepoModel; file: AtlasFileEntry }) {
  const isSvg = isSvgPath(file.path);
  const [state, setState] = useState<{
    loading: boolean;
    result: AtlasImageFetchResult | null;
  }>(() => {
    const cached = getCachedAtlasFileImage(repo, file);
    if (cached && repo.isDemo) return { loading: false, result: cached };
    return { loading: true, result: null };
  });
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [useFallback, setUseFallback] = useState(false);

  useEffect(() => {
    setDims(null);
    setImgFailed(false);
    setUseFallback(false);

    if (repo.isDemo) {
      const cached = getCachedAtlasFileImage(repo, file);
      if (cached) {
        setState({ loading: false, result: cached });
        return;
      }
    }

    const controller = new AbortController();
    setState({ loading: true, result: null });

    const timer = window.setTimeout(() => {
      fetchAtlasFileImage(repo, file, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setState({ loading: false, result: res });
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setState({
              loading: false,
              result: { status: 'error', message: tr('Miniatura no disponible.') },
            });
          }
        });
    }, repo.isDemo ? 0 : HOVER_FETCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [repo, file]);

  const imgSrc =
    state.result?.status === 'ready'
      ? useFallback && state.result.fallbackUrl
        ? state.result.fallbackUrl
        : state.result.url
      : null;

  return (
    <div className="mt-2.5 overflow-hidden rounded-lg border border-zinc-800/90 bg-[#09090f]">
      <div className="flex items-center justify-between border-b border-zinc-800/80 bg-[#11111a] px-2.5 py-1 text-[10px]">
        <span className="font-medium text-zinc-300">
          {isSvg ? tr('Vista previa SVG') : tr('Vista previa de imagen')}
          {dims && (
            <span className="ml-1.5 font-mono text-teal-300">
              {dims.w}×{dims.h}
            </span>
          )}
        </span>
        <span className="font-mono text-indigo-300">{tr('Doble clic → ampliar')}</span>
      </div>

      {state.loading ? (
        <div className="flex h-[124px] items-center justify-center p-3">
          <div className="rp-shimmer h-full w-full rounded-md" />
        </div>
      ) : imgSrc && !imgFailed ? (
        <div
          style={THUMB_CHECKER_STYLE}
          className="flex max-h-[164px] min-h-[100px] items-center justify-center overflow-hidden p-2"
        >
          <img
            src={imgSrc}
            alt={file.name}
            onLoad={(e) => {
              const el = e.currentTarget;
              if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                setDims({ w: el.naturalWidth, h: el.naturalHeight });
              }
            }}
            onError={() => {
              if (state.result?.status === 'ready' && state.result.fallbackUrl && !useFallback) {
                setUseFallback(true);
                return;
              }
              setImgFailed(true);
            }}
            className="max-h-[148px] max-w-full rounded object-contain shadow"
          />
        </div>
      ) : (
        <div className="px-2.5 py-2 text-[10px] text-zinc-400">
          {state.result?.status === 'error'
            ? state.result.message
            : tr('Haz doble clic para abrir la imagen en el visor.')}
        </div>
      )}
    </div>
  );
}

function FileCodePeek({ repo, file }: { repo: AtlasRepoModel; file: AtlasFileEntry }) {
  const [peek, setPeek] = useState<{
    loading: boolean;
    result: AtlasCodeFetchResult | null;
  }>(() => {
    const cached = getCachedAtlasFileCode(repo, file);
    if (cached) return { loading: false, result: cached };
    return { loading: file.text && !file.binary && !file.symlink, result: null };
  });

  useEffect(() => {
    if (file.symlink) {
      setPeek({ loading: false, result: { status: 'symlink', message: tr('Enlace simbólico (symlink).') } });
      return;
    }
    if (file.binary || !file.text) {
      setPeek({
        loading: false,
        result: { status: 'binary', message: tr('Archivo binario · sin vista previa de texto.') },
      });
      return;
    }

    const cached = getCachedAtlasFileCode(repo, file);
    if (cached) {
      setPeek({ loading: false, result: cached });
      return;
    }

    const controller = new AbortController();
    setPeek({ loading: true, result: null });

    // Brief hover dwell debounce so sweeping across many squares makes 0 unnecessary requests
    const timer = window.setTimeout(() => {
      fetchAtlasFileCode(repo, file, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setPeek({ loading: false, result: res });
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setPeek({
              loading: false,
              result: { status: 'error', message: tr('Vista previa no disponible.') },
            });
          }
        });
    }, repo.isDemo ? 0 : HOVER_FETCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [repo, file]);

  return (
    <div className="mt-2.5 overflow-hidden rounded-lg border border-zinc-800/90 bg-[#09090f]">
      <div className="flex items-center justify-between border-b border-zinc-800/80 bg-[#11111a] px-2.5 py-1 text-[10px]">
        <span className="font-medium text-zinc-300">{tr('Vista previa del código')}</span>
        <span className="font-mono text-indigo-300">{tr('Doble clic → abrir')}</span>
      </div>

      {peek.loading ? (
        <div className="space-y-1.5 p-2.5">
          <div className="rp-shimmer h-2.5 w-3/4 rounded" />
          <div className="rp-shimmer h-2.5 w-5/6 rounded opacity-80" />
          <div className="rp-shimmer h-2.5 w-2/3 rounded opacity-65" />
          <div className="rp-shimmer h-2.5 w-4/5 rounded opacity-55" />
        </div>
      ) : peek.result?.status === 'ready' ? (
        <div className="max-h-[188px] overflow-hidden px-2 py-1.5 font-mono text-[10px] leading-[1.45]">
          {peek.result.lines.slice(0, PREVIEW_MAX_LINES).map((line, idx) => {
            const clipped = line.length > 68 ? `${line.slice(0, 68)}…` : line;
            const tokens = tokenizeCodeLine(clipped, file.language);
            return (
              <div key={idx} className="flex gap-2 whitespace-pre">
                <span className="w-4 shrink-0 select-none text-right tabular-nums text-zinc-600">
                  {idx + 1}
                </span>
                <span className="min-w-0 truncate">
                  {tokens.length === 0
                    ? ' '
                    : tokens.map((tok, ti) => (
                        <span key={ti} className={TOKEN_COLOR_CLASS[tok.kind]}>
                          {tok.text}
                        </span>
                      ))}
                </span>
              </div>
            );
          })}
          {peek.result.lines.length > PREVIEW_MAX_LINES && (
            <div className="mt-1 border-t border-zinc-800/60 pt-1 text-[9.5px] text-zinc-500">
              +{formatExactInt(peek.result.lines.length - PREVIEW_MAX_LINES)} {tr('líneas más · Doble clic para ver completo')}
            </div>
          )}
        </div>
      ) : (
        <div className="px-2.5 py-2 text-[10px] text-zinc-400">
          {peek.result?.message ?? tr('Sin vista previa.')}
        </div>
      )}
    </div>
  );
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
      <span>{node.partialHeat ? tr('En la muestra') : tr('Últimos 30 días')}</span>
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
            {tr('Grupo')}
          </span>
        </div>
        <p className="mt-2 text-[11px] text-zinc-400">
          {node.clusterCount} {tr('archivos adicionales agrupados en')}{' '}
          <span className="font-mono text-zinc-200">{node.clusterFolderPath || node.repoFullName}</span>.
        </p>
        <p className="mt-1.5 text-[10px] text-indigo-300">{tr('Clic para desplegarlos todos')}</p>
      </div>
    );
  }

  if (node.kind === 'file' && node.fileEntry) {
    const f = node.fileEntry;
    const repoTotal =
      rootAgg
        ? metric === 'bytes'
          ? rootAgg.size
          : metric === 'files'
            ? rootAgg.files
            : metric === 'nonBlank'
              ? rootAgg.nonBlank
              : rootAgg.lines
        : 0;
    const fileVal =
      metric === 'bytes'
        ? f.size
        : metric === 'files'
          ? 1
          : metric === 'nonBlank'
            ? f.nonBlank
            : f.lines;
    const pctOfRepo =
      repoTotal > 0 && (metric === 'bytes' || metric === 'files' || f.done)
        ? (fileVal / repoTotal) * 100
        : null;
    const canPreviewImage = !f.symlink && isPreviewableImagePath(f.path);
    const isSvg = !f.symlink && isSvgPath(f.path);

    return (
      <div
        className={`pointer-events-none absolute bottom-14 z-30 w-[360px] max-w-[calc(100%-1.5rem)] rounded-xl border border-zinc-700/90 bg-[#14141b]/96 p-3 text-xs shadow-2xl backdrop-blur-md ${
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
            {translateLabel(f.language)}
          </span>
        </div>

        <div className="mt-2 space-y-1 text-[11px]">
          {activity}
          {repo?.snapshotAt == null && <>
          <div className="flex justify-between gap-3">
            <span className="text-zinc-400">{tr('Líneas exactas')}</span>
            <span className="font-mono font-semibold tabular-nums text-zinc-100">
              {formatFileLinesLabel(f, 'lines')}
            </span>
          </div>
          {f.done && !f.binary && !f.symlink && (
            <div className="flex justify-between gap-3">
              <span className="text-zinc-400">{tr('Sin vacías')}</span>
              <span className="font-mono tabular-nums text-zinc-300">
                {formatExactInt(f.nonBlank)}
              </span>
            </div>
          )}
          </>}
          <div className="flex justify-between gap-3">
            <span className="text-zinc-400">{tr('Tamaño')}</span>
            <span className="font-mono tabular-nums text-zinc-300">{formatBytes(f.size)}</span>
          </div>
          {pctOfRepo !== null && (
            <div className="flex justify-between gap-3">
              <span className="text-zinc-400">{tr('Peso en')} {repo?.name}</span>
              <span className="font-mono tabular-nums text-indigo-300">
                {pctOfRepo < 0.1 ? '<0.1%' : `${pctOfRepo.toFixed(1)}%`}
              </span>
            </div>
          )}
        </div>

        {repo &&
          (canPreviewImage ? (
            <FileImagePeek repo={repo} file={f} />
          ) : (
            <FileCodePeek repo={repo} file={f} />
          ))}

        <div className="mt-2 border-t border-zinc-800/80 pt-1.5 text-[10px] text-zinc-400">
          {tr('Clic: inspeccionar ·')}{' '}
          <span className="text-indigo-300">
            {isSvg
              ? tr('Doble clic: ver SVG y código aquí')
              : canPreviewImage
                ? tr('Doble clic: ver imagen aquí')
                : tr('Doble clic: abrir código aquí')}
          </span>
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
          <span className="text-zinc-400">{tr('Líneas exactas')}</span>
          <span className="font-mono font-semibold tabular-nums text-zinc-100">
            {formatDirLinesLabel(agg, 'lines')}
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-zinc-400">{tr('Sin vacías')}</span>
          <span className="font-mono tabular-nums text-zinc-300">
            {formatExactInt(agg.nonBlank)}
            {agg.pending > 0 ? '+' : ''}
          </span>
        </div>
        </>}
        <div className="flex justify-between gap-3">
          <span className="text-zinc-400">{tr('Tamaño · Archivos')}</span>
          <span className="font-mono tabular-nums text-zinc-300">
            {formatBytes(agg.size)} · {formatExactInt(agg.files)}
          </span>
        </div>
      </div>

      {topLangs.length > 0 && (
        <div className="mt-2.5 border-t border-zinc-800/80 pt-2">
          <div className="mb-1 flex items-center justify-between text-[10px] text-zinc-400">
            <span>{tr('Composición por tipo')}</span>
            {basis === 'bytes_while_counting' && (
              <span className="text-amber-300">{tr('por bytes (contando…)')}</span>
            )}
            {basis === 'bytes_no_text' && (
              <span className="text-teal-300">{tr('por bytes (sin texto)')}</span>
            )}
            {basis === 'files' && (
              <span className="text-indigo-300">{tr('% de archivos')}</span>
            )}
          </div>
          <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
            {stats
              .filter((s) => s.percentage > 0)
              .slice(0, 6)
              .map((lang) => (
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
                <span>{translateLabel(lang.language)}</span>
                <span className="font-mono text-zinc-400">
                  {lang.percentage > 0
                    ? `${lang.percentage.toFixed(1)}%`
                    : tr('{0}% arch.', lang.filePercentage.toFixed(1))}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="mt-2 border-t border-zinc-800/80 pt-1.5 text-[10px] text-indigo-300">
        {node.expandable
          ? node.expanded
            ? tr('Clic: colapsar · Arrastra para mover con su rama')
            : tr('Clic: desplegar ({0} carpetas · {1} archivos) · Arrastra para mover', agg.childDirs.length, agg.childFiles.length)
          : tr('Carpeta vacía · Arrastra para mover')}
      </div>
    </div>
  );
});
