import { BarChart3, BookOpen, Bot, Gauge, KeyRound, Radar, UserSearch } from 'lucide-react';
import type { AppMode, RateLimitState } from '../types/github';
import { formatResetCountdown } from '../utils/format';

const sections = [
  ['radiography', 'Radiografía', Radar],
  ['profile', 'Usuario / Org', UserSearch],
  ['comparator', 'Comparador', BarChart3],
  ['bot', 'Monitor Bot', Bot],
] as const;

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
    <header className="rp-header sticky top-0 z-40">
      <div className="rp-frame mx-auto flex flex-wrap items-center justify-between gap-x-3 lg:flex-nowrap">
        <div className="inline-flex items-center gap-2.5 py-3.5 text-xl font-bold tracking-[-.045em]">
          <img width="34" height="34" src="/pulse.svg" alt="" />
          <span>
            Repo<span className="text-[#b8a5ff]">Pulse</span>
          </span>
        </div>

        <nav
          aria-label="Modos de análisis"
          className="rp-nav order-3 flex w-full lg:order-2 lg:w-auto"
        >
          {sections.map(([key, label, Icon]) => (
            <button
              type="button"
              key={key}
              aria-current={mode === key ? 'page' : undefined}
              onClick={() => onModeChange(key)}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </nav>

        {/* Rate limit + Token */}
        <div className="rp-tools order-2 flex shrink-0 items-center gap-2 lg:order-3">
          <button
            type="button"
            onClick={onCheckQuota}
            aria-label="Consultar cuota de GitHub"
            title={
              !rateLimit.core.resetAt
                ? 'Consultar cuota de GitHub'
                : `API Core: ${rateLimit.core.remaining}/${rateLimit.core.limit} req/h | API Search: ${rateLimit.search.remaining}/${rateLimit.search.limit} req/min${searchReset ? ` (reset en ${searchReset})` : ''}`
            }
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 font-mono text-[11px] tabular-nums transition-colors ${coreColor}`}
          >
            <Gauge className="h-3.5 w-3.5 shrink-0 opacity-80" />
            <span>
              {rateLimit.core.resetAt
                ? `${rateLimit.core.remaining}/${rateLimit.core.limit}`
                : 'API'}
            </span>
            {rateLimit.search.resetAt && (
              <span className="hidden text-zinc-500 min-[1536px]:inline">
                · búsq. {rateLimit.search.remaining}/{rateLimit.search.limit}
              </span>
            )}
          </button>

          <button
            type="button"
            aria-label={rateLimit.hasToken ? 'Token activo' : 'GitHub Token'}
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
            {rateLimit.hasToken && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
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
