import { tr } from '../i18n';
import { AlertTriangle, Clock, KeyRound, Sparkles } from 'lucide-react';
import { formatResetCountdown } from '../utils/format';

interface RateLimitBannerProps {
  message: string;
  isRateLimit?: boolean;
  resetAt?: number | null;
  onOpenTokenModal: () => void;
  onLoadDemo: () => void;
}

export function RateLimitBanner({
  message,
  isRateLimit = true,
  resetAt = null,
  onOpenTokenModal,
  onLoadDemo,
}: RateLimitBannerProps) {
  const countdown = formatResetCountdown(resetAt);

  return (
    <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/15 text-amber-400">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-amber-200">
                {isRateLimit ? tr('Límite de API de GitHub alcanzado (403 / 429)') : tr('No se pudieron obtener datos en directo')}
              </h3>
              {countdown && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] text-amber-300">
                  <Clock className="h-3 w-3" />
                  {tr('Reset en')} {countdown}
                </span>
              )}
            </div>
            <p className="text-xs leading-relaxed text-zinc-300">{message}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <button
            type="button"
            onClick={onOpenTokenModal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-800"
          >
            <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
            {tr('Añadir GitHub Token')}
          </button>
          <button
            type="button"
            onClick={onLoadDemo}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {tr('Cargar datos demo')}
          </button>
        </div>
      </div>
    </div>
  );
}
