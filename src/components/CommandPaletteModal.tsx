import { tr } from '../i18n';
import {
  Compass,
  FileCode2,
  FolderGit2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  filterCommandItems,
  type CommandCategory,
  type PaletteCommand,
} from '../utils/commandPalette';

interface CommandPaletteModalProps {
  commands: readonly PaletteCommand[];
  onClose: () => void;
}

const CATEGORY_ORDER: CommandCategory[] = [
  'Acciones',
  'Modos',
  'Repositorios',
  'Archivos del Atlas',
];

function CategoryIcon({ category }: { category: CommandCategory }) {
  if (category === 'Modos') return <Compass className="h-3.5 w-3.5 text-indigo-400" />;
  if (category === 'Acciones') return <Sparkles className="h-3.5 w-3.5 text-violet-300" />;
  if (category === 'Repositorios') return <FolderGit2 className="h-3.5 w-3.5 text-emerald-400" />;
  return <FileCode2 className="h-3.5 w-3.5 text-sky-400" />;
}

export function CommandPaletteModal({ commands, onClose }: CommandPaletteModalProps) {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const modal = dialogRef.current;
    if (!modal) return;
    modal.showModal();
    inputRef.current?.focus();
    return () => modal.close();
  }, []);

  const filtered = useMemo(() => filterCommandItems(commands, query), [commands, query]);

  // Group filtered items while maintaining flat keyboard index order
  const grouped = useMemo(() => {
    const groups: Array<{ category: CommandCategory; items: Array<{ cmd: PaletteCommand; flatIdx: number }> }> = [];
    const byCat = new Map<CommandCategory, PaletteCommand[]>();
    for (const cmd of filtered) {
      const list = byCat.get(cmd.category);
      if (list) list.push(cmd);
      else byCat.set(cmd.category, [cmd]);
    }
    let flatIdx = 0;
    for (const cat of CATEGORY_ORDER) {
      const list = byCat.get(cat);
      if (!list || list.length === 0) continue;
      groups.push({
        category: cat,
        items: list.map((cmd) => ({ cmd, flatIdx: flatIdx++ })),
      });
    }
    return groups;
  }, [filtered]);

  const flatOrdered = useMemo(
    () => grouped.flatMap((g) => g.items.map((x) => x.cmd)),
    [grouped]
  );

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  const execute = (cmd: PaletteCommand | undefined) => {
    if (!cmd) return;
    onClose();
    cmd.run();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => (flatOrdered.length > 0 ? (i + 1) % flatOrdered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) =>
        flatOrdered.length > 0 ? (i - 1 + flatOrdered.length) % flatOrdered.length : 0
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      execute(flatOrdered[selectedIdx]);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-label={tr('Paleta de comandos de RepoPulse')}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="rp-modal-anim m-auto mt-[10vh] max-h-[78dvh] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-2xl border border-indigo-400/30 bg-[#101018]/96 p-0 text-inherit shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm"
    >
      <div className="flex flex-col" onKeyDown={handleKeyDown}>
        <div className="flex items-center gap-2.5 border-b border-zinc-800/90 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-indigo-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr('Buscar modo, acción, repo o archivo del Atlas…')}
            aria-label={tr('Buscar comandos, repositorios o archivos')}
            className="min-w-0 flex-1 bg-transparent text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Cerrar paleta de comandos')}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[54dvh] overflow-y-auto p-2">
          {grouped.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-zinc-500">
              {tr('No hay coincidencias para «')}{query}{tr('».')}
            </div>
          ) : (
            <div className="space-y-3">
              {grouped.map((group) => (
                <div key={tr(group.category)}>
                  <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    {group.category}
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map(({ cmd, flatIdx }) => {
                      const active = flatIdx === selectedIdx;
                      return (
                        <button
                          key={cmd.id}
                          type="button"
                          onMouseEnter={() => setSelectedIdx(flatIdx)}
                          onClick={() => execute(cmd)}
                          className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                            active
                              ? 'bg-indigo-500/20 text-white'
                              : 'text-zinc-300 hover:bg-zinc-900/70'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <CategoryIcon category={cmd.category} />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium">{cmd.label}</div>
                              {cmd.subtitle && (
                                <div className="truncate font-mono text-[10px] text-zinc-400">
                                  {cmd.subtitle}
                                </div>
                              )}
                            </div>
                          </div>
                          {active && (
                            <span className="shrink-0 rounded border border-indigo-400/35 bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200">
                              Enter
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 bg-[#0b0b12] px-4 py-2 font-mono text-[10px] text-zinc-500">
          <span>{tr('↑↓ navegar · Enter ejecutar · Esc cerrar')}</span>
          <span>{tr('Atajo global: Ctrl+K / ⌘K')}</span>
        </div>
      </div>
    </dialog>
  );
}
