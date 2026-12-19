import { tr } from '../../i18n';
import { Bookmark, BookmarkPlus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Watchlist } from '../../types/github';

interface WatchlistBarProps {
  watchlists: Watchlist[];
  currentRepos: string[];
  onLoadWatchlist: (watchlist: Watchlist) => void;
  onSaveWatchlist: (name: string) => void;
  onDeleteWatchlist: (id: string) => void;
}

export function WatchlistBar({
  watchlists,
  currentRepos,
  onLoadWatchlist,
  onSaveWatchlist,
  onDeleteWatchlist,
}: WatchlistBarProps) {
  const [saving, setSaving] = useState(false);
  const [listName, setListName] = useState('');

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = listName.trim();
    if (!trimmed || currentRepos.length === 0) return;
    onSaveWatchlist(trimmed);
    setListName('');
    setSaving(false);
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800/80 bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400">
          <Bookmark className="h-3.5 w-3.5 text-indigo-400" />
          {tr('Listas guardadas')}
        </span>

        {watchlists.length === 0 ? (
          <span className="text-xs text-zinc-500">{tr('Ninguna aún')}</span>
        ) : (
          watchlists.map((wl) => (
            <div
              key={wl.id}
              className="group inline-flex items-center overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/70 text-xs transition-colors hover:border-zinc-700"
            >
              <button
                type="button"
                onClick={() => onLoadWatchlist(wl)}
                className="px-2.5 py-1 text-zinc-200 hover:text-indigo-300"
                title={tr('Cargar {0}', wl.repos.join(', '))}
              >
                {wl.name}{' '}
                <span className="font-mono text-[10px] text-zinc-500">
                  ({wl.repos.length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteWatchlist(wl.id)}
                aria-label={tr('Eliminar lista {0}', wl.name)}
                className="border-l border-zinc-800 px-1.5 py-1 text-zinc-600 transition-colors hover:bg-rose-500/10 hover:text-rose-400"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))
        )}
      </div>

      <div>
        {saving ? (
          <form onSubmit={handleSave} className="flex flex-wrap items-center gap-1.5">
            <input
              type="text"
              value={listName}
              onChange={(e) => setListName(e.target.value)}
              placeholder={tr('Ej. Mi lista de emuladores')}
              autoFocus
              className="w-44 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!listName.trim()}
              className="rounded-lg bg-indigo-500 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
            >
              {tr('Guardar')}
            </button>
            <button
              type="button"
              onClick={() => {
                setSaving(false);
                setListName('');
              }}
              className="rounded-lg border border-zinc-800 px-2 py-1 text-xs text-zinc-400 hover:text-zinc-200"
            >
              {tr('Cancelar')}
            </button>
          </form>
        ) : (
          <button
            type="button"
            disabled={currentRepos.length === 0}
            onClick={() => setSaving(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            {tr('Guardar lista actual')}
          </button>
        )}
      </div>
    </div>
  );
}
