import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileCode2,
  Loader2,
  Search,
  WrapText,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AtlasFileEntry, AtlasRepoModel } from '../../types/github';
import {
  fetchAtlasFileCode,
  getCachedAtlasFileCode,
  type AtlasCodeFetchResult,
} from '../../services/atlasCodeFetcher';
import { formatBytes, formatExactInt, formatFileLinesLabel } from '../../utils/codeAtlas';
import { TOKEN_COLOR_CLASS, tokenizeCodeLine } from '../../utils/codeHighlight';

interface AtlasCodeModalProps {
  repo: AtlasRepoModel;
  file: AtlasFileEntry;
  onClose: () => void;
}

const INITIAL_LINE_LIMIT = 2000;

export function AtlasCodeModal({ repo, file, onClose }: AtlasCodeModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const codeScrollRef = useRef<HTMLDivElement>(null);

  const [state, setState] = useState<
    { loading: true; result: null } | { loading: false; result: AtlasCodeFetchResult }
  >(() => {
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

  useEffect(() => {
    const cached = getCachedAtlasFileCode(repo, file);
    if (cached) {
      setState({ loading: false, result: cached });
      return;
    }

    const controller = new AbortController();
    setState({ loading: true, result: null });
    setShowAllLines(false);
    setSearch('');
    setMatchCursor(0);

    fetchAtlasFileCode(repo, file, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setState({ loading: false, result: res });
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        setState({
          loading: false,
          result: {
            status: 'error',
            message: 'No se pudo cargar el código del archivo.',
          },
        });
      });

    return () => controller.abort();
  }, [repo, file]);

  const allLines = state.result?.status === 'ready' ? state.result.lines : [];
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

  // Scroll the active search match into view
  const activeMatchLine = matchedLineIndices.length > 0 ? matchedLineIndices[matchCursor % matchedLineIndices.length] : -1;
  useEffect(() => {
    if (activeMatchLine < 0) return;
    if (activeMatchLine >= INITIAL_LINE_LIMIT && !showAllLines) {
      setShowAllLines(true);
      return;
    }
    const row = codeScrollRef.current?.querySelector<HTMLElement>(`[data-line="${activeMatchLine}"]`);
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [activeMatchLine, showAllLines]);

  const handleCopyCode = async () => {
    if (state.result?.status !== 'ready') return;
    try {
      await navigator.clipboard.writeText(state.result.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const githubUrl = `https://github.com/${repo.fullName}/blob/${encodeURIComponent(repo.ref)}/${file.path
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;

  const sourceBadge =
    state.result?.status === 'ready'
      ? state.result.source === 'demo'
        ? 'Código demo offline'
        : state.result.source === 'raw_cdn'
          ? 'raw.githubusercontent.com · 0 cuota API'
          : state.result.source === 'cache'
            ? 'Caché local'
            : 'GitHub REST Blob'
      : null;

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-label={`Código fuente de ${file.name}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="rp-modal-anim m-auto flex h-[min(86dvh,820px)] w-[calc(100%-1.5rem)] max-w-5xl flex-col overflow-hidden rounded-2xl border border-indigo-400/30 bg-[#0d0d14] p-0 text-zinc-100 shadow-2xl backdrop:bg-black/75 backdrop:backdrop-blur-sm"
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
            <FileCode2 className="h-4 w-4" style={{ color: file.languageColor }} />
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
                {file.language}
              </span>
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
              <span>·</span>
              <span>{formatFileLinesLabel(file, 'lines')}</span>
              {file.done && !file.binary && !file.symlink && (
                <>
                  <span>·</span>
                  <span>{formatExactInt(file.nonBlank)} sin vacías</span>
                </>
              )}
              <span>·</span>
              <span>{formatBytes(file.size)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {state.result?.status === 'ready' && (
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-500/50 hover:text-white"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          )}
          <a
            href={githubUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-500/50 hover:text-white"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            GitHub
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar visor de código"
            className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-1.5 text-zinc-400 transition-colors hover:border-zinc-700 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Inline search & wrap controls */}
      {state.result?.status === 'ready' && (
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
                placeholder="Buscar dentro del archivo…"
                aria-label="Buscar texto en el código"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-1 pl-8 pr-2.5 font-mono text-[11px] text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {search.trim() && (
              <div className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400">
                <span>
                  {matchedLineIndices.length > 0
                    ? `${(matchCursor % matchedLineIndices.length) + 1}/${matchedLineIndices.length}`
                    : '0 coincidencias'}
                </span>
                {matchedLineIndices.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setMatchCursor((c) => (c - 1 + matchedLineIndices.length) % matchedLineIndices.length)
                      }
                      title="Coincidencia anterior"
                      className="rounded border border-zinc-800 bg-zinc-900 p-0.5 text-zinc-300 hover:border-zinc-700 hover:text-white"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setMatchCursor((c) => (c + 1) % matchedLineIndices.length)}
                      title="Siguiente coincidencia"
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
            Ajustar líneas
          </button>
        </div>
      )}

      {/* Body */}
      <div ref={codeScrollRef} className="min-h-0 flex-1 overflow-auto bg-[#09090f] font-mono text-[12px] leading-[1.6]">
        {state.loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-zinc-400">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
            <div className="text-xs">Cargando código exacto de {file.name}…</div>
          </div>
        ) : state.result.status !== 'ready' ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
            <AlertTriangle className="h-7 w-7 text-amber-400" />
            <p className="max-w-md text-xs text-zinc-300">{state.result.message}</p>
            <a
              href={githubUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Abrir en GitHub
            </a>
          </div>
        ) : visibleLines.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">Archivo vacío (0 líneas).</div>
        ) : (
          <div className="py-3">
            {state.result.isDemo && (
              <div className="mx-4 mb-3 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 font-sans text-[11px] text-indigo-200">
                Modo demo offline: este fragmento ilustra la estructura del módulo sin consultar GitHub. En repositorios reales verás el archivo completo exacto.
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
                  Mostrando {formatExactInt(INITIAL_LINE_LIMIT)} de {formatExactInt(totalLines)} líneas
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllLines(true)}
                  className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1 font-medium text-indigo-200 hover:bg-indigo-500/25"
                >
                  Mostrar todas las líneas
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 bg-[#101018] px-4 py-2 font-mono text-[10px] text-zinc-500">
        <span>Esc para cerrar · Doble clic en cualquier archivo del mapa para abrirlo aquí</span>
        <span>
          {state.result?.status === 'ready'
            ? `${formatExactInt(state.result.lines.length)} líneas cargadas`
            : file.language}
        </span>
      </div>
    </dialog>
  );
}
