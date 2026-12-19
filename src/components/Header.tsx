import { getLanguage, setLanguage, tr } from '../i18n';
import { BookOpen, ChevronDown, Gauge, Languages, KeyRound, Search } from 'lucide-react';
import { getSections } from '../data/sections';
import { useSlidingIndicator } from '../hooks/useSlidingIndicator';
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
  isBusy?: boolean;
  onOpenCommandPalette?: () => void;
}

export function Header({
  mode,
  onModeChange,
  rateLimit,
  onOpenTokenModal,
  onCheckQuota,
  guideOpen,
  onToggleGuide,
  isBusy = false,
  onOpenCommandPalette,
}: HeaderProps) {
  const language = getLanguage();
  const navSlider = useSlidingIndicator<HTMLElement>(mode);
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
          <svg
            width="34"
            height="34"
            viewBox="0 0 36 36"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <defs>
              <linearGradient id="rp-brand-grad" x1="0" y1="0" x2=".8" y2="1">
                <stop stopColor="#b7a3ff" />
                <stop offset="1" stopColor="#6541ef" />
              </linearGradient>
            </defs>
            <rect
              x=".5"
              y=".5"
              width="35"
              height="35"
              rx="10"
              fill="url(#rp-brand-grad)"
              stroke="#baa7ff"
              strokeOpacity=".65"
            />
            <path
              d="M5 19H11L15.5 8L20 27L24 16L26 19H31"
              stroke="#fff"
              strokeWidth="2.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={isBusy ? 'rp-ecg-busy' : undefined}
            />
          </svg>
          <span>
            Repo<span className="text-[#b8a5ff]">Pulse</span>
          </span>
        </div>

        <nav
          ref={navSlider.containerRef}
          data-has-slider={navSlider.ready ? 'true' : 'false'}
          aria-label={tr('Modos de análisis')}
          className="rp-nav order-3 flex w-full lg:order-2 lg:w-auto"
        >
          {getSections().map(([key, label, Icon]) => (
            <button
              type="button"
              key={key}
              data-slide-key={key}
              aria-current={mode === key ? 'page' : undefined}
              onClick={() => onModeChange(key)}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
          <span
            aria-hidden="true"
            className="rp-nav-indicator"
            style={navSlider.indicatorStyle}
          />
        </nav>

        {/* Rate limit + Command Palette + Token + Guide */}
        <div className="rp-tools order-2 flex shrink-0 items-center gap-2 lg:order-3">
          <button
            type="button"
            onClick={onCheckQuota}
            aria-label={tr('Consultar cuota de GitHub')}
            title={
              !rateLimit.core.resetAt
                ? tr('Consultar cuota de GitHub')
                : `API Core: ${rateLimit.core.remaining}/${rateLimit.core.limit} req/h | API Search: ${rateLimit.search.remaining}/${rateLimit.search.limit} req/min${searchReset ? tr(' (reset en {0})', searchReset) : ''}`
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
              <span className="hidden text-zinc-500 min-[1600px]:inline">
                {tr('· búsq.')} {rateLimit.search.remaining}/{rateLimit.search.limit}
              </span>
            )}
          </button>

          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label={tr('Abrir paleta de comandos (Ctrl+K)')}
              title={tr('Buscar comandos, repos o archivos (Ctrl+K)')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-indigo-400/50 hover:text-indigo-200"
            >
              <Search className="h-3.5 w-3.5" />
              <kbd className="hidden rounded border border-zinc-700/80 bg-zinc-950/80 px-1 py-0.5 font-mono text-[10px] leading-none text-zinc-400 sm:inline">
                Ctrl K
              </kbd>
            </button>
          )}

          <button
            type="button"
            aria-label={rateLimit.hasToken ? tr('Token activo') : 'GitHub Token'}
            onClick={onOpenTokenModal}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              rateLimit.hasToken
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/80'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span className="hidden sm:inline lg:hidden xl:inline">
              {rateLimit.hasToken ? tr('Token activo') : 'GitHub Token'}
            </span>
            {rateLimit.hasToken && (
              <span className="relative flex h-2 w-2 items-center justify-center">
                <span className="rp-radar-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
              </span>
            )}
          </button>

          <label className="rp-language" title={tr('Idioma')}>
            <Languages size={15} aria-hidden="true" />
            <span aria-hidden="true">{language.toUpperCase()}</span>
            <ChevronDown size={12} aria-hidden="true" />
            <select
              aria-label={tr('Idioma')}
              value={language}
              onChange={event => setLanguage(event.target.value === 'es' ? 'es' : 'en')}
            >
              <option lang="en" value="en">English</option>
              <option lang="es" value="es">Español</option>
            </select>
          </label>

          <button
            type="button"
            onClick={onToggleGuide}
            aria-label={tr('Guía')}
            aria-pressed={guideOpen}
            aria-expanded={guideOpen}
            aria-controls={guideOpen ? 'quick-guide' : undefined}
            title={guideOpen ? tr('Ocultar guía lateral') : tr('Mostrar guía lateral')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              guideOpen
                ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/20'
                : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/80'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span className="hidden sm:inline lg:hidden xl:inline">{tr('Guía')}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
