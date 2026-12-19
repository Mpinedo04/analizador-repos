import { tr, translateLabel } from '../../i18n';
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  FileCode2,
  Flame,
  Folder,
  FolderGit2,
  Map as MapIcon,
  Pause,
  Play,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AtlasRepoModel } from '../../types/github';
import type { HeatReport } from '../../utils/atlasHistory';
import {
  buildDoorPreviewSummary,
  type GalleryLocation,
  type GalleryRoomPlan,
  type WalkSearchEntry,
  type WalkTourStop,
} from '../../utils/atlasGalleryLayout';
import { formatExactInt, getDepthPalette } from '../../utils/codeAtlas';

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

interface WalkTeleportModalProps {
  entries: WalkSearchEntry[];
  onSelect: (entry: WalkSearchEntry) => void;
  onClose: () => void;
}

export function WalkTeleportModal({ entries, onSelect, onClose }: WalkTeleportModalProps) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    const q = normalizeText(query.trim());
    if (!q) return entries.slice(0, 36);
    const tokens = q.split(/\s+/).filter(Boolean);
    const scored: Array<{ entry: WalkSearchEntry; score: number }> = [];
    for (const entry of entries) {
      const hay = normalizeText(`${entry.name} ${entry.path} ${entry.repoName} ${entry.subtitle}`);
      if (!tokens.every((t) => hay.includes(t))) continue;
      let score = 10;
      const nName = normalizeText(entry.name);
      if (nName === q) score += 100;
      else if (nName.startsWith(q)) score += 60;
      else if (nName.includes(q)) score += 30;
      if (entry.kind === 'dir' || entry.kind === 'repo') score += 8;
      scored.push({ entry, score });
    }
    scored.sort((a, b) => b.score - a.score || b.entry.sortWeight - a.entry.sortWeight);
    return scored.slice(0, 40).map((s) => s.entry);
  }, [entries, query]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tr('Teletransporte rápido en la galería 3D')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="pointer-events-auto absolute inset-0 z-40 flex items-start justify-center bg-black/55 p-4 pt-16 backdrop-blur-sm"
    >
      <div className="flex max-h-[min(74vh,560px)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-indigo-400/35 bg-[#0c0c15]/95 shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-zinc-800/90 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-indigo-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor((c) => Math.min(Math.max(0, filtered.length - 1), c + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === 'Enter' && filtered[cursor]) {
                e.preventDefault();
                onSelect(filtered[cursor]);
              }
            }}
            placeholder={tr('Teletransportarse a cualquier archivo, carpeta o repo…')}
            className="min-w-0 flex-1 bg-transparent font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />
          <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            Esc
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Cerrar teletransporte')}
            className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              {tr('No hay salas ni archivos que coincidan con «')}{query}{tr('».')}
            </div>
          ) : (
            <ul className="space-y-0.5">
              {filtered.map((entry, idx) => {
                const active = idx === cursor;
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onMouseEnter={() => setCursor(idx)}
                      onClick={() => onSelect(entry)}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-colors ${
                        active ? 'bg-indigo-500/20 text-white' : 'text-zinc-300 hover:bg-zinc-900/90'
                      }`}
                    >
                      <span
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
                        style={{
                          borderColor: `${entry.accentColor}55`,
                          backgroundColor: `${entry.accentColor}1a`,
                          color: entry.accentColor,
                        }}
                      >
                        {entry.kind === 'repo' ? (
                          <FolderGit2 className="h-3.5 w-3.5" />
                        ) : entry.kind === 'dir' ? (
                          <Folder className="h-3.5 w-3.5" />
                        ) : (
                          <FileCode2 className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-mono text-xs font-semibold text-zinc-100">
                            {entry.name}
                          </span>
                          <span className="rounded bg-zinc-800/90 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-zinc-400">
                            {entry.kind === 'repo' ? 'Repo' : entry.kind === 'dir' ? tr('Sala') : tr('Archivo')}
                          </span>
                          {entry.heatCount > 0 && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-orange-500/20 px-1.5 py-0.5 font-mono text-[9px] text-orange-200">
                              <Flame className="h-2.5 w-2.5" />
                              {entry.heatCount}
                            </span>
                          )}
                        </div>
                        <div className="truncate font-mono text-[10px] text-zinc-400">
                          {entry.subtitle}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-indigo-300">{tr('Ir ↵')}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

interface WalkExpandedMapModalProps {
  roomPlan: GalleryRoomPlan;
  visibleRepos: AtlasRepoModel[];
  heat?: Map<string, HeatReport>;
  playerPos: { x: number; z: number; yaw: number };
  onTeleportLocation: (dest: GalleryLocation) => void;
  onApproachInRoom: (targetId: string) => void;
  onClose: () => void;
}

export function WalkExpandedMapModal({
  roomPlan,
  visibleRepos,
  heat,
  playerPos,
  onTeleportLocation,
  onApproachInRoom,
  onClose,
}: WalkExpandedMapModalProps) {
  const [tab, setTab] = useState<'room' | 'tree'>('room');
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || (e.code === 'KeyM' && !e.repeat && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const toSvgX = (wx: number) => 190 + (wx / Math.max(1, roomPlan.roomWidth)) * 308;
  const toSvgY = (wz: number) => 190 + (wz / Math.max(1, roomPlan.roomDepth)) * 308;
  const playerDeg = (-playerPos.yaw * 180) / Math.PI;

  const currentRepoKey =
    roomPlan.location.kind === 'dir' ? roomPlan.location.repoFullName.toLowerCase() : null;
  const currentDirPath = roomPlan.location.kind === 'dir' ? roomPlan.location.dirPath : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={tr('Mapa ampliado de la galería 3D')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[min(84vh,680px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-indigo-400/35 bg-[#0c0c15]/95 shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/90 px-4 py-3">
          <div className="flex items-center gap-2">
            <MapIcon className="h-4 w-4 text-indigo-400" />
            <h3 className="font-mono text-xs font-semibold text-white">{tr('Mapa interactivo ·')} {roomPlan.title}</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setTab('room')}
                aria-pressed={tab === 'room'}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  tab === 'room' ? 'bg-indigo-500/25 text-indigo-100' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tr('Plano de esta sala')}
              </button>
              <button
                type="button"
                onClick={() => setTab('tree')}
                aria-pressed={tab === 'tree'}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  tab === 'tree' ? 'bg-indigo-500/25 text-indigo-100' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tr('Árbol de carpetas')}
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Cerrar mapa')}
              className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {tab === 'room' ? (
          <div className="flex flex-col items-center gap-3 overflow-y-auto p-4 sm:flex-row sm:items-start">
            <div className="shrink-0">
              <svg
                width="380"
                height="380"
                viewBox="0 0 380 380"
                className="block max-w-full rounded-xl border border-zinc-800 bg-[#07070d]"
              >
                <rect
                  x="36"
                  y="36"
                  width="308"
                  height="308"
                  rx="8"
                  fill="#0e0e18"
                  stroke={roomPlan.accentColor}
                  strokeOpacity="0.55"
                  strokeWidth="2"
                />
                <line
                  x1="190"
                  y1="48"
                  x2="190"
                  y2="332"
                  stroke={roomPlan.accentColor}
                  strokeOpacity="0.2"
                  strokeDasharray="5 5"
                  strokeWidth="1.5"
                />
                <text x="190" y="24" textAnchor="middle" fill="#71717a" fontSize="10" fontFamily="monospace">
                  {tr('NORTE · SUBCARPETAS')}
                </text>
                <text x="190" y="366" textAnchor="middle" fill="#71717a" fontSize="10" fontFamily="monospace">
                  {tr('SUR · SALIDA / ALAS')}
                </text>

                {/* Wall framed artworks */}
                {roomPlan.frames.map((f) => {
                  const mx = f.wall === 'west' ? 40 : 340;
                  const my = toSvgY(f.z);
                  return (
                    <g
                      key={`emap-${f.id}`}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredLabel(`${f.file.name} (${translateLabel(f.file.language)})`)}
                      onMouseLeave={() => setHoveredLabel(null)}
                      onClick={() => {
                        onApproachInRoom(f.id);
                        onClose();
                      }}
                    >
                      <rect
                        x={mx - 4}
                        y={my - 11}
                        width="8"
                        height="22"
                        rx="2"
                        fill={f.heatColor ?? f.file.languageColor}
                      />
                      <title>{tr('{0} — Clic para acercarte', f.file.name)}</title>
                    </g>
                  );
                })}

                {/* Floor monoliths & pedestals */}
                {roomPlan.exhibits.map((ex) => {
                  const mx = toSvgX(ex.x);
                  const my = toSvgY(ex.z);
                  return (
                    <g
                      key={`emap-${ex.id}`}
                      className="cursor-pointer"
                      onMouseEnter={() =>
                        setHoveredLabel(
                          `${ex.file.name} · ${ex.metricLabel}${ex.isLargestInRoom ? tr(' · ★ Mayor') : ''}${ex.heatCount > 0 ? ` · 🔥 ${ex.heatCount}` : ''}`
                        )
                      }
                      onMouseLeave={() => setHoveredLabel(null)}
                      onClick={() => {
                        onApproachInRoom(ex.id);
                        onClose();
                      }}
                    >
                      <rect
                        x={mx - 9}
                        y={my - 9}
                        width="18"
                        height="18"
                        rx={ex.kind === 'pedestal' ? 9 : 3}
                        fill={ex.heatColor ?? ex.file.languageColor}
                        stroke={ex.isLargestInRoom ? '#fbbf24' : '#ffffff'}
                        strokeOpacity={ex.isLargestInRoom ? 0.95 : 0.25}
                        strokeWidth={ex.isLargestInRoom ? 2 : 1}
                      />
                      <title>{tr('{0} — Clic para teletransportarte frente a él', ex.file.name)}</title>
                    </g>
                  );
                })}

                {/* Doors */}
                {roomPlan.doors.map((d) => {
                  const mx = toSvgX(d.x);
                  const my = d.wall === 'north' ? 36 : 344;
                  return (
                    <g
                      key={`emap-${d.id}`}
                      className="cursor-pointer"
                      onMouseEnter={() =>
                        setHoveredLabel(
                          `${d.label}${d.previewSummary ? ` · ${d.previewSummary}` : ''}`
                        )
                      }
                      onMouseLeave={() => setHoveredLabel(null)}
                      onClick={() => {
                        onTeleportLocation(d.destination);
                        onClose();
                      }}
                    >
                      <rect
                        x={mx - 18}
                        y={my - 5}
                        width="36"
                        height="10"
                        rx="3"
                        fill={d.heatColor ?? d.accentColor}
                      />
                      <title>{tr('{0} — Clic para entrar', d.label)}</title>
                    </g>
                  );
                })}

                {/* Live player pose */}
                <g transform={`translate(${toSvgX(playerPos.x).toFixed(1)}, ${toSvgY(playerPos.z).toFixed(1)}) rotate(${playerDeg.toFixed(1)})`}>
                  <path d="M 0 0 L -13 -28 L 13 -28 Z" fill="#818cf8" fillOpacity="0.3" />
                  <circle cx="0" cy="0" r="5.5" fill="#ffffff" stroke="#818cf8" strokeWidth="2" />
                </g>
              </svg>
              <div className="mt-2 h-4 text-center font-mono text-[10px] text-indigo-200">
                {hoveredLabel ?? tr('Haz clic en cualquier obra para ir frente a ella o en una puerta para cruzar')}
              </div>
            </div>

            <div className="min-w-0 flex-1 space-y-3 text-xs">
              {roomPlan.doors.length > 0 && (
                <div>
                  <div className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    {tr('Puertas (')}{roomPlan.doors.length})
                  </div>
                  <div className="space-y-1">
                    {roomPlan.doors.map((d) => (
                      <button
                        key={`list-${d.id}`}
                        type="button"
                        onClick={() => {
                          onTeleportLocation(d.destination);
                          onClose();
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/70 px-2.5 py-1.5 text-left hover:border-indigo-500/45 hover:bg-zinc-900"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono text-[11px] font-medium text-zinc-100">{d.label}</div>
                          {d.previewSummary && (
                            <div className="truncate text-[10px] text-zinc-400">{d.previewSummary}</div>
                          )}
                        </div>
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: d.heatColor ?? d.accentColor }}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {roomPlan.exhibits.length + roomPlan.frames.length > 0 && (
                <div>
                  <div className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    {tr('Obras en esta ala (')}{roomPlan.exhibits.length + roomPlan.frames.length})
                  </div>
                  <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                    {[
                      ...roomPlan.exhibits.map((ex) => ({
                        id: ex.id,
                        name: ex.file.name,
                        detail: `${translateLabel(ex.file.language)} · ${ex.metricLabel}`,
                        color: ex.heatColor ?? ex.file.languageColor,
                        badge: ex.isLargestInRoom ? '★' : ex.heatCount > 0 ? `🔥${ex.heatCount}` : null,
                      })),
                      ...roomPlan.frames.map((f) => ({
                        id: f.id,
                        name: f.file.name,
                        detail: `${translateLabel(f.file.language)} · ${f.metricLabel}`,
                        color: f.heatColor ?? f.file.languageColor,
                        badge: f.heatCount > 0 ? `🔥${f.heatCount}` : null,
                      })),
                    ].map((item) => (
                      <button
                        key={`item-${item.id}`}
                        type="button"
                        onClick={() => {
                          onApproachInRoom(item.id);
                          onClose();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg border border-zinc-800/70 bg-zinc-950/60 px-2.5 py-1.5 text-left hover:border-indigo-500/45 hover:bg-zinc-900"
                      >
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                          style={{ backgroundColor: item.color }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-mono text-[11px] text-zinc-100">{item.name}</div>
                          <div className="truncate text-[10px] text-zinc-500">{item.detail}</div>
                        </div>
                        {item.badge && (
                          <span className="shrink-0 font-mono text-[10px] text-amber-300">{item.badge}</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <div className="space-y-3">
              {visibleRepos.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    onTeleportLocation({ kind: 'lobby' });
                    onClose();
                  }}
                  className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                    roomPlan.location.kind === 'lobby'
                      ? 'border-indigo-400/60 bg-indigo-500/20 text-white'
                      : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-indigo-500/40'
                  }`}
                >
                  <Compass className="h-4 w-4 text-indigo-400" />
                  <span className="font-mono font-semibold">{tr('Vestíbulo principal (')}{visibleRepos.length} {tr('repositorios)')}</span>
                </button>
              )}

              {visibleRepos.map((repo) => {
                const dirs = Array.from(repo.dirs.values()).sort((a, b) => a.path.localeCompare(b.path));
                const report = heat?.get(repo.fullName);
                return (
                  <div key={repo.fullName} className="rounded-xl border border-zinc-800/90 bg-zinc-950/60 p-2.5">
                    <div className="mb-1.5 flex items-center justify-between px-1 font-mono text-[11px] font-semibold text-indigo-200">
                      <span className="inline-flex items-center gap-1.5">
                        <FolderGit2 className="h-3.5 w-3.5" />
                        {repo.fullName}
                      </span>
                      <span className="text-[10px] font-normal text-zinc-400">
                        {formatExactInt(repo.dirs.get('')?.files ?? 0)} {tr('archivos')}
                      </span>
                    </div>
                    <div className="space-y-0.5">
                      {dirs.map((dir) => {
                        const isHere =
                          currentRepoKey === repo.fullName.toLowerCase() && currentDirPath === dir.path;
                        const touches = report?.counts.get(dir.path) ?? 0;
                        const palette = getDepthPalette(dir.depth);
                        return (
                          <button
                            key={`${repo.fullName}:${dir.path}`}
                            type="button"
                            onClick={() => {
                              onTeleportLocation({
                                kind: 'dir',
                                repoFullName: repo.fullName,
                                dirPath: dir.path,
                                wing: 0,
                              });
                              onClose();
                            }}
                            style={{ paddingLeft: `${8 + dir.depth * 14}px` }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg py-1.5 pr-2.5 text-left transition-colors ${
                              isHere
                                ? 'bg-indigo-500/25 text-white'
                                : 'text-zinc-300 hover:bg-zinc-900 hover:text-white'
                            }`}
                          >
                            <span className="inline-flex min-w-0 items-center gap-1.5">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: palette.color }}
                              />
                              <span className="truncate font-mono text-[11px]">
                                {dir.path === '' ? tr('{0} (raíz)', repo.name) : dir.name}
                              </span>
                            </span>
                            <span className="inline-flex shrink-0 items-center gap-2 font-mono text-[10px] text-zinc-400">
                              <span>{buildDoorPreviewSummary(dir)}</span>
                              {touches > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-orange-300">
                                  <Flame className="h-2.5 w-2.5" />
                                  {touches}
                                </span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface WalkAutoTourBarProps {
  stop: WalkTourStop;
  index: number;
  total: number;
  playing: boolean;
  isFullscreen: boolean;
  onStep: (delta: number) => void;
  onTogglePlay: () => void;
  onStop: () => void;
}

export function WalkAutoTourBar({
  stop,
  index,
  total,
  playing,
  isFullscreen,
  onStep,
  onTogglePlay,
  onStop,
}: WalkAutoTourBarProps) {
  return (
    <div
      className={`pointer-events-auto absolute left-1/2 z-20 flex w-[min(480px,calc(100%-1.5rem))] -translate-x-1/2 items-center justify-between gap-3 rounded-xl border border-violet-400/45 bg-[#0d0d16]/95 px-3.5 py-2 text-xs shadow-2xl backdrop-blur-md ${
        isFullscreen ? 'bottom-12' : 'bottom-16'
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-300" />
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-violet-300">
            {tr('Piloto automático')} {index + 1}/{total}
          </span>
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: stop.accentColor }}
          />
          <span className="truncate font-mono text-xs font-semibold text-zinc-100">{stop.title}</span>
        </div>
        <p className="mt-0.5 truncate text-[11px] text-zinc-400">{stop.caption}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => onStep(-1)}
          aria-label={tr('Parada anterior del recorrido')}
          className="rounded-md border border-zinc-800 bg-zinc-900/80 p-1 text-zinc-300 hover:border-zinc-700 hover:text-white"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={playing ? tr('Pausar piloto automático') : tr('Reanudar piloto automático')}
          className="rounded-md border border-violet-400/40 bg-violet-500/20 p-1 text-violet-200 hover:bg-violet-500/30"
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          onClick={() => onStep(1)}
          aria-label={tr('Siguiente parada del recorrido')}
          className="rounded-md border border-zinc-800 bg-zinc-900/80 p-1 text-zinc-300 hover:border-zinc-700 hover:text-white"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onStop}
          aria-label={tr('Detener piloto automático')}
          className="rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
