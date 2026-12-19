import { tr, translateLabel } from '../../i18n';
import {
  AlertTriangle,
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Music,
  Search,
  Sun,
  WrapText,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AtlasFileEntry, AtlasRepoModel } from '../../types/github';
import {
  detectAtlasMediaKind,
  fetchAtlasFileCode,
  fetchAtlasFileImage,
  fetchAtlasFileMedia,
  getCachedAtlasFileCode,
  getCachedAtlasFileImage,
  getCachedAtlasFileMedia,
  type AtlasCodeFetchResult,
  type AtlasImageFetchResult,
  type AtlasMediaFetchResult,
} from '../../services/atlasCodeFetcher';

const AtlasMediaViewer = lazy(() => import('./AtlasMediaViewer'));
import { buildRawGitHubUrl } from '../../services/githubApi';
import {
  formatBytes,
  formatExactInt,
  formatFileLinesLabel,
  isRasterImagePath,
  isSvgPath,
} from '../../utils/codeAtlas';
import { TOKEN_COLOR_CLASS, tokenizeCodeLine } from '../../utils/codeHighlight';

interface AtlasCodeModalProps {
  repo: AtlasRepoModel;
  file: AtlasFileEntry;
  closeOnKeyE?: boolean;
  onClose: () => void;
}

type ImageBackdrop = 'checker' | 'dark' | 'light';
type SvgViewTab = 'preview' | 'code';

const INITIAL_LINE_LIMIT = 2000;

const CHECKER_STYLE = {
  backgroundImage:
    'linear-gradient(45deg, rgba(255,255,255,0.06) 25%, transparent 25%), ' +
    'linear-gradient(-45deg, rgba(255,255,255,0.06) 25%, transparent 25%), ' +
    'linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.06) 75%), ' +
    'linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.06) 75%)',
  backgroundSize: '20px 20px',
  backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
  backgroundColor: '#12121a',
} as const;

export function AtlasCodeModal({ repo, file, closeOnKeyE = false, onClose }: AtlasCodeModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const codeScrollRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const closeSynchronously = () => {
    if (dialogRef.current?.open) {
      dialogRef.current.close();
    }
    onCloseRef.current();
  };

  const isRaster = isRasterImagePath(file.path) && !file.symlink;
  const isSvg = isSvgPath(file.path) && !file.symlink;
  const isImageCapable = isRaster || isSvg;
  const mediaKind = !file.symlink ? detectAtlasMediaKind(file.path) : null;
  const isInteractiveMedia = mediaKind !== null;

  const [svgTab, setSvgTab] = useState<SvgViewTab>('preview');
  const [imageBackdrop, setImageBackdrop] = useState<ImageBackdrop>('checker');
  const [zoomMode, setZoomMode] = useState<'fit' | 'scale'>('fit');
  const [zoomScale, setZoomScale] = useState(1);
  const [imgDims, setImgDims] = useState<{ w: number; h: number } | null>(null);
  const [imgLoading, setImgLoading] = useState(true);
  const [imgDecodeError, setImgDecodeError] = useState(false);
  const [usedFallbackUrl, setUsedFallbackUrl] = useState(false);
  const [mediaUsedFallback, setMediaUsedFallback] = useState(false);
  const [mediaPlayError, setMediaPlayError] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  const [mediaState, setMediaState] = useState<
    { loading: true; result: null } | { loading: false; result: AtlasMediaFetchResult }
  >(() => {
    if (!mediaKind) {
      return {
        loading: false,
        result: { status: 'unsupported', message: tr('Sin vista previa multimedia.') },
      };
    }
    const cached = getCachedAtlasFileMedia(repo, file);
    if (cached) return { loading: false, result: cached };
    return { loading: true, result: null };
  });

  const [imageState, setImageState] = useState<
    { loading: true; result: null } | { loading: false; result: AtlasImageFetchResult }
  >(() => {
    if (!isImageCapable) {
      return {
        loading: false,
        result: { status: 'unsupported', message: tr('Sin vista previa de imagen.') },
      };
    }
    const cached = getCachedAtlasFileImage(repo, file);
    if (cached) return { loading: false, result: cached };
    return { loading: true, result: null };
  });

  const [codeState, setCodeState] = useState<
    { loading: true; result: null } | { loading: false; result: AtlasCodeFetchResult }
  >(() => {
    if (isRaster || isInteractiveMedia) {
      return {
        loading: false,
        result: { status: 'binary', message: tr('Archivo multimedia / 3D.') },
      };
    }
    const cached = getCachedAtlasFileCode(repo, file);
    if (cached) return { loading: false, result: cached };
    return { loading: true, result: null };
  });

  const [search, setSearch] = useState('');
  const [matchCursor, setMatchCursor] = useState(0);
  const [wrapLines, setWrapLines] = useState(false);
  const [showAllLines, setShowAllLines] = useState(false);
  const [copied, setCopied] = useState(false);

  useLayoutEffect(() => {
    const modal = dialogRef.current;
    if (!modal) return;
    if (!modal.open) modal.showModal();
    return () => {
      if (modal.open) modal.close();
    };
  }, []);

  // Allow closing the viewer with E in Walk Mode (when not typing inside search/inputs)
  useEffect(() => {
    if (!closeOnKeyE) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'KeyE' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (dialogRef.current?.open) {
        dialogRef.current.close();
      }
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [closeOnKeyE]);

  // Load image preview for raster images & SVGs
  useEffect(() => {
    setSvgTab('preview');
    setZoomMode('fit');
    setZoomScale(1);
    setImgDims(null);
    setImgDecodeError(false);
    setUsedFallbackUrl(false);

    if (!isImageCapable) {
      setImgLoading(false);
      setImageState({
        loading: false,
        result: { status: 'unsupported', message: tr('Sin vista previa de imagen.') },
      });
      return;
    }

    const cached = getCachedAtlasFileImage(repo, file);
    if (cached) {
      setImgLoading(true);
      setImageState({ loading: false, result: cached });
      return;
    }

    const controller = new AbortController();
    setImgLoading(true);
    setImageState({ loading: true, result: null });

    fetchAtlasFileImage(repo, file, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setImageState({ loading: false, result: res });
          if (res.status !== 'ready') setImgLoading(false);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        setImgLoading(false);
        setImageState({
          loading: false,
          result: { status: 'error', message: tr('No se pudo cargar la vista previa de la imagen.') },
        });
      });

    return () => controller.abort();
  }, [repo, file, isImageCapable]);

  // Load interactive 3D (.glb/.gltf), HDRI (.hdr), Audio & Video media URLs
  useEffect(() => {
    setMediaUsedFallback(false);
    setMediaPlayError(false);
    setPlaybackRate(1);
    setAudioPlaying(false);

    if (!mediaKind) {
      setMediaState({
        loading: false,
        result: { status: 'unsupported', message: tr('Sin vista previa multimedia.') },
      });
      return;
    }

    const cached = getCachedAtlasFileMedia(repo, file);
    if (cached) {
      setMediaState({ loading: false, result: cached });
      return;
    }

    const controller = new AbortController();
    setMediaState({ loading: true, result: null });

    fetchAtlasFileMedia(repo, file, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setMediaState({ loading: false, result: res });
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        setMediaState({
          loading: false,
          result: { status: 'error', message: tr('No se pudo cargar el recurso multimedia.') },
        });
      });

    return () => controller.abort();
  }, [repo, file, mediaKind]);

  // Load source code for text files & SVGs
  useEffect(() => {
    setShowAllLines(false);
    setSearch('');
    setMatchCursor(0);

    if (isRaster || isInteractiveMedia) {
      setCodeState({
        loading: false,
        result: { status: 'binary', message: isInteractiveMedia ? tr('Recurso 3D / multimedia.') : tr('Imagen rasterizada.') },
      });
      return;
    }

    const cached = getCachedAtlasFileCode(repo, file);
    if (cached) {
      setCodeState({ loading: false, result: cached });
      return;
    }

    const controller = new AbortController();
    setCodeState({ loading: true, result: null });

    fetchAtlasFileCode(repo, file, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setCodeState({ loading: false, result: res });
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        setCodeState({
          loading: false,
          result: {
            status: 'error',
            message: tr('No se pudo cargar el código del archivo.'),
          },
        });
      });

    return () => controller.abort();
  }, [repo, file, isRaster, isInteractiveMedia]);

  const showingImageView = isRaster || (isSvg && svgTab === 'preview');

  const allLines = codeState.result?.status === 'ready' ? codeState.result.lines : [];
  const totalLines = allLines.length;
  const visibleLines = useMemo(
    () => (showAllLines || totalLines <= INITIAL_LINE_LIMIT ? allLines : allLines.slice(0, INITIAL_LINE_LIMIT)),
    [allLines, showAllLines, totalLines]
  );

  // Compute matching 0-based line indices for inline search
  const matchedLineIndices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || allLines.length === 0) return [];
    const hits: number[] = [];
    for (let i = 0; i < allLines.length; i += 1) {
      if (allLines[i].toLowerCase().includes(q)) hits.push(i);
    }
    return hits;
  }, [allLines, search]);

  useEffect(() => {
    setMatchCursor(0);
  }, [search]);

  const activeMatchLine =
    matchedLineIndices.length > 0 ? matchedLineIndices[matchCursor % matchedLineIndices.length] : -1;
  useEffect(() => {
    if (showingImageView || activeMatchLine < 0) return;
    if (activeMatchLine >= INITIAL_LINE_LIMIT && !showAllLines) {
      setShowAllLines(true);
      return;
    }
    const row = codeScrollRef.current?.querySelector<HTMLElement>(`[data-line="${activeMatchLine}"]`);
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [activeMatchLine, showAllLines, showingImageView]);

  const handleCopyCode = async () => {
    if (codeState.result?.status !== 'ready') return;
    try {
      await navigator.clipboard.writeText(codeState.result.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const stepZoom = (delta: number) => {
    setZoomMode('scale');
    setZoomScale((prev) => {
      const next = Math.round((prev + delta) * 100) / 100;
      return Math.max(0.25, Math.min(5, next));
    });
  };

  const githubUrl = `https://github.com/${repo.fullName}/blob/${encodeURIComponent(repo.ref)}/${file.path
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;

  const rawDirectUrl =
    !repo.isDemo && !repo.isPrivate
      ? buildRawGitHubUrl(repo.owner, repo.name, repo.commitSha || repo.ref, file.path)
      : null;

  const activeImgSrc =
    imageState.result?.status === 'ready'
      ? usedFallbackUrl && imageState.result.fallbackUrl
        ? imageState.result.fallbackUrl
        : imageState.result.url
      : null;

  const activeMediaSrc =
    mediaState.result?.status === 'ready'
      ? mediaUsedFallback && mediaState.result.fallbackUrl
        ? mediaState.result.fallbackUrl
        : mediaState.result.url
      : null;

  const activeSource = isInteractiveMedia
    ? mediaState.result?.status === 'ready'
      ? mediaState.result.source
      : null
    : showingImageView
      ? imageState.result?.status === 'ready'
        ? imageState.result.source
        : null
      : codeState.result?.status === 'ready'
        ? codeState.result.source
        : null;

  const sourceBadge =
    activeSource === 'demo'
      ? isImageCapable || isInteractiveMedia
        ? tr('Vista demo offline')
        : tr('Código demo offline')
      : activeSource === 'raw_cdn'
        ? tr('raw.githubusercontent.com · 0 cuota API')
        : activeSource === 'cache'
          ? tr('Caché local')
          : activeSource === 'rest'
            ? 'GitHub REST Blob'
            : null;

  const backdropStyle =
    imageBackdrop === 'checker'
      ? CHECKER_STYLE
      : imageBackdrop === 'light'
        ? { backgroundColor: '#f4f4f5' }
        : { backgroundColor: '#09090f' };

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-label={isImageCapable ? tr('Visor de {0}', file.name) : tr('Código fuente de {0}', file.name)}
      onCancel={(e) => {
        e.preventDefault();
        closeSynchronously();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeSynchronously();
      }}
      className="rp-modal-anim m-auto flex h-[min(86dvh,840px)] w-[calc(100%-1.5rem)] max-w-5xl flex-col overflow-hidden rounded-2xl border border-indigo-400/30 bg-[#0d0d14] p-0 text-zinc-100 shadow-2xl backdrop:bg-black/75 backdrop:backdrop-blur-sm"
    >
      {/* Top header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/90 bg-[#12121b] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
            style={{
              borderColor: `${file.languageColor}55`,
              backgroundColor: `${file.languageColor}1e`,
            }}
          >
            {isImageCapable ? (
              <ImageIcon className="h-4 w-4" style={{ color: file.languageColor }} />
            ) : mediaKind === 'gltf' ? (
              <Box className="h-4 w-4" style={{ color: file.languageColor }} />
            ) : mediaKind === 'hdr' ? (
              <Sun className="h-4 w-4" style={{ color: file.languageColor }} />
            ) : mediaKind === 'audio' ? (
              <Music className="h-4 w-4" style={{ color: file.languageColor }} />
            ) : mediaKind === 'video' ? (
              <Film className="h-4 w-4" style={{ color: file.languageColor }} />
            ) : (
              <FileCode2 className="h-4 w-4" style={{ color: file.languageColor }} />
            )}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate font-mono text-sm font-semibold text-white">{file.name}</h2>
              <span
                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium"
                style={{
                  borderColor: `${file.languageColor}66`,
                  backgroundColor: `${file.languageColor}20`,
                  color: '#f4f4f5',
                }}
              >
                <span className="h-1.5 w-1.5 rounded-[2px]" style={{ backgroundColor: file.languageColor }} />
                {translateLabel(file.language)}
              </span>
              {imgDims && showingImageView && (
                <span className="rounded-full border border-teal-500/40 bg-teal-500/15 px-2 py-0.5 font-mono text-[10px] text-teal-200">
                  {formatExactInt(imgDims.w)} × {formatExactInt(imgDims.h)} px
                </span>
              )}
              {sourceBadge && (
                <span className="rounded-full border border-zinc-700/80 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                  {sourceBadge}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] text-zinc-400">
              <span className="truncate text-zinc-300">
                {repo.fullName}/{file.path}
              </span>
              {!isRaster && !isInteractiveMedia && (
                <>
                  <span>·</span>
                  <span>{formatFileLinesLabel(file, 'lines')}</span>
                </>
              )}
              {file.done && !file.binary && !file.symlink && (
                <>
                  <span>·</span>
                  <span>{formatExactInt(file.nonBlank)} {tr('sin vacías')}</span>
                </>
              )}
              <span>·</span>
              <span>{formatBytes(file.size)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {!showingImageView && codeState.result?.status === 'ready' && (
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-500/50 hover:text-white"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? tr('Copiado') : tr('Copiar')}
            </button>
          )}
          {rawDirectUrl && (isImageCapable || isInteractiveMedia) && (
            <a
              href={activeImgSrc || activeMediaSrc || rawDirectUrl}
              target="_blank"
              rel="noreferrer"
              download={file.name}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-teal-500/50 hover:text-white"
            >
              <Download className="h-3.5 w-3.5" />
              Original
            </a>
          )}
          {!repo.isDemo && (
            <a
              href={githubUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-500/50 hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              GitHub
            </a>
          )}
          <button
            type="button"
            onClick={closeSynchronously}
            aria-label={tr('Cerrar visor')}
            title={closeOnKeyE ? tr('Cerrar visor (E o Esc)') : tr('Cerrar visor (Esc)')}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/70 p-1.5 text-zinc-400 transition-colors hover:border-zinc-700 hover:text-white"
          >
            {closeOnKeyE && (
              <kbd className="rounded border border-zinc-700/80 bg-zinc-950 px-1 py-0.5 font-mono text-[9px] text-zinc-400">
                E
              </kbd>
            )}
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Mode & Controls Toolbar */}
      {isInteractiveMedia ? null : isImageCapable ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-[#0f0f17] px-4 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {isSvg && (
              <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSvgTab('preview')}
                  aria-pressed={svgTab === 'preview'}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                    svgTab === 'preview'
                      ? 'bg-indigo-500/25 text-indigo-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  {tr('Vista previa')}
                </button>
                <button
                  type="button"
                  onClick={() => setSvgTab('code')}
                  aria-pressed={svgTab === 'code'}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors ${
                    svgTab === 'code'
                      ? 'bg-indigo-500/25 text-indigo-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  {tr('Código SVG')}
                </button>
              </div>
            )}

            {showingImageView && (
              <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
                {([
                  ['checker', tr('Cuadrícula')],
                  ['dark', tr('Oscuro')],
                  ['light', tr('Claro')],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setImageBackdrop(key)}
                    aria-pressed={imageBackdrop === key}
                    className={`rounded-md px-2 py-1 font-medium transition-colors ${
                      imageBackdrop === key
                        ? 'bg-zinc-800 text-zinc-100'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {showingImageView ? (
            <div className="inline-flex items-center gap-1 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => stepZoom(-0.25)}
                title={tr('Alejar')}
                aria-label={tr('Alejar imagen')}
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:border-zinc-700 hover:text-white"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoomMode('scale');
                  setZoomScale(1);
                }}
                title={tr('Tamaño real (100%)')}
                className={`rounded-lg border px-2 py-1 transition-colors ${
                  zoomMode === 'scale' && Math.abs(zoomScale - 1) < 0.01
                    ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:text-white'
                }`}
              >
                {zoomMode === 'fit' ? tr('Ajuste') : `${Math.round(zoomScale * 100)}%`}
              </button>
              <button
                type="button"
                onClick={() => stepZoom(0.25)}
                title={tr('Acercar')}
                aria-label={tr('Acercar imagen')}
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:border-zinc-700 hover:text-white"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoomMode('fit');
                  setZoomScale(1);
                }}
                title={tr('Ajustar al visor')}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-sans transition-colors ${
                  zoomMode === 'fit'
                    ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:text-white'
                }`}
              >
                <Maximize2 className="h-3 w-3" />
                {tr('Ajustar')}
              </button>
            </div>
          ) : (
            codeState.result?.status === 'ready' && (
              <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                <div className="relative min-w-[180px] flex-1 max-w-xs">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={tr('Buscar en el SVG…')}
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1 pl-8 pr-2.5 font-mono text-[11px] text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setWrapLines((w) => !w)}
                  aria-pressed={wrapLines}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    wrapLines
                      ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <WrapText className="h-3.5 w-3.5" />
                  {tr('Ajustar líneas')}
                </button>
              </div>
            )
          )}
        </div>
      ) : (
        codeState.result?.status === 'ready' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-[#0f0f17] px-4 py-2 text-xs">
            <div className="flex min-w-[200px] flex-1 items-center gap-2">
              <div className="relative flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && matchedLineIndices.length > 0) {
                      e.preventDefault();
                      setMatchCursor((c) =>
                        e.shiftKey
                          ? (c - 1 + matchedLineIndices.length) % matchedLineIndices.length
                          : (c + 1) % matchedLineIndices.length
                      );
                    }
                  }}
                  placeholder={tr('Buscar dentro del archivo…')}
                  aria-label={tr('Buscar texto en el código')}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1 pl-8 pr-2.5 font-mono text-[11px] text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              {search.trim() && (
                <div className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400">
                  <span>
                    {matchedLineIndices.length > 0
                      ? `${(matchCursor % matchedLineIndices.length) + 1}/${matchedLineIndices.length}`
                      : tr('0 coincidencias')}
                  </span>
                  {matchedLineIndices.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setMatchCursor((c) => (c - 1 + matchedLineIndices.length) % matchedLineIndices.length)
                        }
                        title={tr('Coincidencia anterior')}
                        className="rounded border border-zinc-800 bg-zinc-900 p-0.5 text-zinc-300 hover:border-zinc-700 hover:text-white"
                      >
                        <ChevronUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setMatchCursor((c) => (c + 1) % matchedLineIndices.length)}
                        title={tr('Siguiente coincidencia')}
                        className="rounded border border-zinc-800 bg-zinc-900 p-0.5 text-zinc-300 hover:border-zinc-700 hover:text-white"
                      >
                        <ChevronDown className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setWrapLines((w) => !w)}
              aria-pressed={wrapLines}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                wrapLines
                  ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-200'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <WrapText className="h-3.5 w-3.5" />
              {tr('Ajustar líneas')}
            </button>
          </div>
        )
      )}

      {/* Body */}
      {isInteractiveMedia ? (
        mediaState.loading ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-[#09090f] p-8 text-zinc-300">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
            <div className="text-xs">{tr('Preparando vista interactiva de')} {file.name}…</div>
          </div>
        ) : mediaState.result.status !== 'ready' || !activeMediaSrc ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-[#09090f] p-8 text-center">
            <AlertTriangle className="h-7 w-7 text-amber-400" />
            <p className="max-w-md text-xs text-zinc-300">
              {mediaState.result.status !== 'ready'
                ? mediaState.result.message
                : tr('No se pudo cargar este recurso multimedia.')}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {rawDirectUrl && (
                <a
                  href={rawDirectUrl}
                  target="_blank"
                  rel="noreferrer"
                  download={file.name}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-500 hover:text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  {tr('Descargar archivo')}
                </a>
              )}
              {!repo.isDemo && (
                <a
                  href={githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {tr('Abrir en GitHub')}
                </a>
              )}
            </div>
          </div>
        ) : mediaState.result.kind === 'gltf' || mediaState.result.kind === 'hdr' ? (
          <Suspense
            fallback={
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-[#090a12] p-8 text-zinc-300">
                <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
                <div className="text-xs">{tr('Inicializando visor WebGL 3D…')}</div>
              </div>
            }
          >
            <AtlasMediaViewer
              kind={mediaState.result.kind}
              url={mediaState.result.url}
              fallbackUrl={mediaState.result.fallbackUrl}
              isDemo={mediaState.result.isDemo}
              fileName={file.name}
              accentColor={file.languageColor}
            />
          </Suspense>
        ) : mediaState.result.kind === 'audio' ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 bg-[#09090f] p-6">
            <div className="w-full max-w-xl rounded-2xl border border-violet-500/30 bg-[#10101b] p-6 shadow-2xl">
              <div className="mb-5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-violet-400/40 bg-violet-500/15 text-violet-300">
                    <Music className="h-6 w-6" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-mono text-sm font-semibold text-white">{file.name}</div>
                    <div className="font-mono text-[11px] text-zinc-400">
                      {translateLabel(file.language)} · {formatBytes(file.size)}
                      {mediaState.result.isDemo ? tr(' · Sintetizado demo offline') : ''}
                    </div>
                  </div>
                </div>
                <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 font-mono text-[10px]">
                  {[0.75, 1, 1.25, 1.5].map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => {
                        setPlaybackRate(rate);
                        if (audioElRef.current) audioElRef.current.playbackRate = rate;
                      }}
                      className={`rounded px-1.5 py-0.5 transition-colors ${
                        playbackRate === rate
                          ? 'bg-violet-500/30 text-violet-100'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {rate}×
                    </button>
                  ))}
                </div>
              </div>

              {/* Animated studio equalizer bars */}
              <div
                aria-hidden="true"
                className="mb-5 flex h-20 items-end justify-center gap-1.5 rounded-xl border border-zinc-800/80 bg-[#090912] px-4 py-3"
              >
                {Array.from({ length: 24 }, (_, idx) => {
                  const baseH = 22 + ((idx * 19 + 7) % 58);
                  return (
                    <span
                      key={idx}
                      style={{
                        height: `${audioPlaying ? baseH : Math.max(14, Math.round(baseH * 0.28))}%`,
                        transitionDelay: `${(idx % 6) * 35}ms`,
                      }}
                      className={`w-1.5 rounded-full transition-all duration-300 ${
                        audioPlaying
                          ? 'animate-pulse bg-gradient-to-t from-violet-500 via-indigo-400 to-cyan-300'
                          : 'bg-zinc-700/70'
                      }`}
                    />
                  );
                })}
              </div>

              {mediaPlayError ? (
                <div className="flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{tr('No se pudo reproducir este archivo de audio (puede ser Git LFS privado o un códec no soportado).')}</span>
                </div>
              ) : (
                <audio
                  ref={audioElRef}
                  src={activeMediaSrc}
                  controls
                  preload="metadata"
                  onPlay={() => setAudioPlaying(true)}
                  onPause={() => setAudioPlaying(false)}
                  onEnded={() => setAudioPlaying(false)}
                  onError={() => {
                    if (
                      mediaState.result?.status === 'ready' &&
                      mediaState.result.fallbackUrl &&
                      !mediaUsedFallback
                    ) {
                      setMediaUsedFallback(true);
                      return;
                    }
                    setMediaPlayError(true);
                  }}
                  className="w-full"
                />
              )}
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-[#07070c] p-6">
            {mediaPlayError ? (
              <div className="flex max-w-md flex-col items-center gap-3 rounded-2xl border border-zinc-800 bg-[#101019] p-6 text-center">
                <AlertTriangle className="h-7 w-7 text-amber-400" />
                <p className="text-xs text-zinc-300">
                  {tr('No se pudo reproducir este vídeo en el navegador (puede requerir Git LFS privado o un códec no compatible).')}
                </p>
              </div>
            ) : (
              <video
                src={activeMediaSrc}
                controls
                playsInline
                preload="metadata"
                onError={() => {
                  if (
                    mediaState.result?.status === 'ready' &&
                    mediaState.result.fallbackUrl &&
                    !mediaUsedFallback
                  ) {
                    setMediaUsedFallback(true);
                    return;
                  }
                  setMediaPlayError(true);
                }}
                className="max-h-full max-w-full rounded-xl border border-zinc-800/90 bg-black shadow-2xl"
              />
            )}
          </div>
        )
      ) : showingImageView ? (
        <div
          style={backdropStyle}
          onWheel={(e) => {
            if (!activeImgSrc || imgDecodeError) return;
            e.preventDefault();
            stepZoom(e.deltaY < 0 ? 0.2 : -0.2);
          }}
          className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-6"
        >
          {imageState.loading ? (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-zinc-800/80 bg-[#0d0d14]/90 px-6 py-5 text-zinc-300">
              <Loader2 className="h-6 w-6 animate-spin text-teal-400" />
              <div className="text-xs">{tr('Cargando imagen')} {file.name}…</div>
            </div>
          ) : imageState.result.status !== 'ready' || imgDecodeError || !activeImgSrc ? (
            <div className="flex max-w-md flex-col items-center gap-3 rounded-2xl border border-zinc-800 bg-[#0d0d14]/95 p-6 text-center">
              <AlertTriangle className="h-7 w-7 text-amber-400" />
              <p className="text-xs text-zinc-300">
                {imageState.result.status !== 'ready'
                  ? imageState.result.message
                  : tr('No se pudo decodificar la imagen (puede ser un puntero Git LFS privado o un archivo dañado).')}
              </p>
              {!repo.isDemo && (
                <a
                  href={githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {tr('Abrir en GitHub')}
                </a>
              )}
            </div>
          ) : (
            <>
              {imgLoading && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30 backdrop-blur-[1px]">
                  <Loader2 className="h-7 w-7 animate-spin text-teal-400" />
                </div>
              )}
              <img
                src={activeImgSrc}
                alt={tr('{0} en {1}', file.name, repo.fullName)}
                onClick={() => {
                  if (zoomMode === 'fit') {
                    setZoomMode('scale');
                    setZoomScale(1);
                  } else {
                    setZoomMode('fit');
                    setZoomScale(1);
                  }
                }}
                onLoad={(e) => {
                  const el = e.currentTarget;
                  setImgLoading(false);
                  setImgDecodeError(false);
                  if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                    setImgDims({ w: el.naturalWidth, h: el.naturalHeight });
                  }
                }}
                onError={() => {
                  if (
                    imageState.result?.status === 'ready' &&
                    imageState.result.fallbackUrl &&
                    !usedFallbackUrl
                  ) {
                    setUsedFallbackUrl(true);
                    return;
                  }
                  setImgLoading(false);
                  setImgDecodeError(true);
                }}
                style={
                  zoomMode === 'fit'
                    ? undefined
                    : {
                        width: imgDims ? `${Math.round(imgDims.w * zoomScale)}px` : `${Math.round(zoomScale * 100)}%`,
                        maxWidth: 'none',
                        maxHeight: 'none',
                      }
                }
                className={`rounded-lg shadow-2xl ring-1 ring-white/10 transition-opacity duration-200 ${
                  imgLoading ? 'opacity-0' : 'opacity-100'
                } ${
                  zoomMode === 'fit'
                    ? 'max-h-full max-w-full cursor-zoom-in object-contain'
                    : 'cursor-zoom-out'
                }`}
              />
            </>
          )}
        </div>
      ) : (
        <div ref={codeScrollRef} className="min-h-0 flex-1 overflow-auto bg-[#09090f] font-mono text-[12px] leading-[1.6]">
          {codeState.loading ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-zinc-400">
              <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
              <div className="text-xs">{tr('Cargando código exacto de')} {file.name}…</div>
            </div>
          ) : codeState.result.status !== 'ready' ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <AlertTriangle className="h-7 w-7 text-amber-400" />
              <p className="max-w-md text-xs text-zinc-300">{codeState.result.message}</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {rawDirectUrl && (
                  <a
                    href={rawDirectUrl}
                    target="_blank"
                    rel="noreferrer"
                    download={file.name}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-500 hover:text-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {tr('Descargar archivo')}
                  </a>
                )}
                {!repo.isDemo && (
                  <a
                    href={githubUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {tr('Abrir en GitHub')}
                  </a>
                )}
              </div>
            </div>
          ) : visibleLines.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-500">{tr('Archivo vacío (0 líneas).')}</div>
          ) : (
            <div className="py-3">
              {codeState.result.isDemo && (
                <div className="mx-4 mb-3 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 font-sans text-[11px] text-indigo-200">
                  {tr('Modo demo offline: este fragmento ilustra la estructura del módulo sin consultar GitHub. En repositorios reales verás el archivo completo exacto.')}
                </div>
              )}
              <table className="w-full border-collapse">
                <tbody>
                  {visibleLines.map((line, idx) => {
                    const isActiveMatch = idx === activeMatchLine;
                    const isMatch =
                      !isActiveMatch &&
                      Boolean(search.trim()) &&
                      line.toLowerCase().includes(search.trim().toLowerCase());
                    const tokens = tokenizeCodeLine(line, file.language);
                    return (
                      <tr
                        key={idx}
                        data-line={idx}
                        className={
                          isActiveMatch
                            ? 'bg-indigo-500/25'
                            : isMatch
                              ? 'bg-amber-500/12'
                              : 'hover:bg-white/[0.025]'
                        }
                      >
                        <td className="w-12 select-none border-r border-zinc-800/70 px-3 text-right align-top text-[11px] tabular-nums text-zinc-500">
                          {idx + 1}
                        </td>
                        <td
                          className={`px-4 align-top ${
                            wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                          }`}
                        >
                          {tokens.length === 0
                            ? '\u00A0'
                            : tokens.map((tok, tIdx) => (
                                <span key={tIdx} className={TOKEN_COLOR_CLASS[tok.kind]}>
                                  {tok.text}
                                </span>
                              ))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {!showAllLines && totalLines > INITIAL_LINE_LIMIT && (
                <div className="flex items-center justify-center gap-3 border-t border-zinc-800/80 px-4 py-4 font-sans text-xs text-zinc-400">
                  <span>
                    {tr('Mostrando')} {formatExactInt(INITIAL_LINE_LIMIT)} {tr('de')} {formatExactInt(totalLines)} {tr('líneas')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAllLines(true)}
                    className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1 font-medium text-indigo-200 hover:bg-indigo-500/25"
                  >
                    {tr('Mostrar todas las líneas')}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 bg-[#101018] px-4 py-2 font-mono text-[10px] text-zinc-500">
        <span>
          {showingImageView
            ? tr('Esc para cerrar · Rueda o clic en la imagen para hacer zoom · Doble clic en cualquier archivo del mapa')
            : tr('Esc para cerrar · Doble clic en cualquier archivo del mapa para abrirlo aquí')}
        </span>
        <span>
          {showingImageView
            ? imgDims
              ? `${formatExactInt(imgDims.w)} × ${formatExactInt(imgDims.h)} px · ${formatBytes(file.size)}`
              : `${translateLabel(file.language)} · ${formatBytes(file.size)}`
            : codeState.result?.status === 'ready'
              ? tr('{0} líneas cargadas', formatExactInt(codeState.result.lines.length))
              : file.language}
        </span>
      </div>
    </dialog>
  );
}
