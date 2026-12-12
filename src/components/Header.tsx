import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  Gauge,
  KeyRound,
  Radar,
  UserSearch,
} from 'lucide-react';
import type { AppMode, RateLimitState } from '../types/github';
import { formatResetCountdown } from '../utils/format';

interface HeaderProps {
  mode: AppMode;
  onModeChange: (mode: AppMode) => void;
  rateLimit: RateLimitState;
  onOpenTokenModal: () => void;
  onCheckQuota: () => void;
  guideOpen: boolean;
  onToggleGuide: () => void;
}

export function Header({
  mode,
  onModeChange,
  rateLimit,
  onOpenTokenModal,
  onCheckQuota,
  guideOpen,
  onToggleGuide,
}: HeaderProps) {
  const corePct =
    rateLimit.core.limit > 0
      ? Math.round((rateLimit.core.remaining / rateLimit.core.limit) * 100)
      : 100;

  const coreColor =
    corePct <= 15
      ? 'text-rose-400 border-rose-500/30 bg-rose-500/10'
      : corePct <= 35
        ? 'text-amber-400 border-amber-500/30 bg-amber-500/10'
        : 'text-zinc-300 border-zinc-800 bg-zinc-900/70';

  const searchReset = formatResetCountdown(rateLimit.search.resetAt);

  return (
    <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-[#09090b]/95 sm:backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2.5 px-4 py-3 sm:px-6 lg:flex-nowrap">
        {/* Brand */}
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/15 text-indigo-400 shadow-inner">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-zinc-100">
                RepoPulse
              </span>
              <span className="hidden rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400 sm:inline-block">
                v2.1
              </span>
            </div>
            <p className="hidden text-[11px] text-zinc-500 xl:block">
              Salud real de repositorios GitHub
            </p>
          </div>
        </div>

        {/* Mode Switcher */}
        <nav
          aria-label="Modos de análisis"
          className="rp-nav order-3 flex w-full shrink-0 items-center border-zinc-800 bg-zinc-950 p-1 sm:rounded-lg sm:border sm:bg-zinc-900/70 lg:order-2 lg:w-auto"
        >
          <button
            type="button"
            aria-current={mode === 'radiography' ? 'page' : undefined}
            onClick={() => onModeChange('radiography')}
            className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-all lg:flex-initial ${
              mode === 'radiography'
                ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Radar className="h-3.5 w-3.5" />
            Radiografía
          </button>
          <button
            type="button"
            aria-current={mode === 'profile' ? 'page' : undefined}
            onClick={() => onModeChange('profile')}
            className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-all lg:flex-initial ${
              mode === 'profile'
                ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <UserSearch className="h-3.5 w-3.5" />
            Usuario / Org
          </button>
          <button
            type="button"
            aria-current={mode === 'comparator' ? 'page' : undefined}
            onClick={() => onModeChange('comparator')}
            className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-all lg:flex-initial ${
              mode === 'comparator'
                ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Comparador
          </button>
          <button
            type="button"
            aria-current={mode === 'bot' ? 'page' : undefined}
            onClick={() => onModeChange('bot')}
            className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-all lg:flex-initial ${
              mode === 'bot'
                ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            Monitor Bot
          </button>
        </nav>

        {/* Rate limit + Token */}
        <div className="order-2 flex shrink-0 items-center gap-2 lg:order-3">
          <button
            type="button"
            onClick={onCheckQuota}
            aria-label="Consultar cuota de GitHub"
            title={!rateLimit.core.resetAt ? 'Consultar cuota de GitHub' : `API Core: ${rateLimit.core.remaining}/${rateLimit.core.limit} req/h | API Search: ${rateLimit.search.remaining}/${rateLimit.search.limit} req/min${searchReset ? ` (reset en ${searchReset})` : ''}`}
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 font-mono text-[11px] tabular-nums transition-colors ${coreColor}`}
          >
            <Gauge className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span>
              {rateLimit.core.resetAt ? `${rateLimit.core.remaining}/${rateLimit.core.limit}` : 'API'}
            </span>
            {rateLimit.search.resetAt && <span className="hidden text-zinc-500 2xl:inline">
              · búsq. {rateLimit.search.remaining}/{rateLimit.search.limit}
            </span>}
          </button>

          <button
            type="button"
            aria-label={rateLimit.hasToken ? "Token activo" : "GitHub Token"}
            onClick={onOpenTokenModal}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              rateLimit.hasToken
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/80'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">
              {rateLimit.hasToken ? 'Token activo' : 'GitHub Token'}
            </span>
            {rateLimit.hasToken && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleGuide}
            aria-label="Guía"
            aria-pressed={guideOpen}
            title={guideOpen ? 'Ocultar guía lateral' : 'Mostrar guía lateral'}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              guideOpen
                ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/20'
                : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/80'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Guía</span>
          </button>
        </div>
      </div>
    </header>
  );
}
