import { tr } from '../i18n';
import { CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck, Trash2, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { RateLimitState } from '../types/github';

interface TokenModalProps {
  initialToken: string;
  rateLimit: RateLimitState;
  onClose: () => void;
  onSaveToken: (token: string) => void;
}

export function TokenModal({
  initialToken,
  rateLimit,
  onClose,
  onSaveToken,
}: TokenModalProps) {
  const [value, setValue] = useState(initialToken);
  const [showToken, setShowToken] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    // Stack over the mobile guide and restore focus to the launcher on close.
    modal.showModal();
    return () => modal.close();
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveToken(value.trim());
    onClose();
  };

  const handleClear = () => {
    setValue('');
    onSaveToken('');
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      className="rp-modal-anim m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md rounded-2xl border border-zinc-800 bg-[#111114] text-inherit shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm"
      aria-modal="true"
      aria-labelledby="token-modal-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
    >
      <div className="p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 id="token-modal-title" className="text-base font-semibold text-zinc-100">
                GitHub Token
              </h2>
              <p className="text-xs text-zinc-400">
                {tr('Opcional · Amplía tu cuota de consultas')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Cerrar modal')}
            className="rounded-lg p-1 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="github-pat-input"
              className="mb-1.5 block text-xs font-medium text-zinc-300"
            >
              Personal Access Token
            </label>
            <div className="relative">
              <input
                id="github-pat-input"
                type={showToken ? 'text' : 'password'}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={tr('ghp_... o github_pat_...')}
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-3.5 pr-10 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500/40"
              />
              <button
                type="button"
                onClick={() => setShowToken((prev) => !prev)}
                aria-label={showToken ? tr('Ocultar token') : tr('Mostrar token')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-zinc-500 hover:text-zinc-200"
              >
                {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-3 text-xs leading-relaxed text-zinc-400">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <p>
                {tr('Usa un token de')} <strong className="text-zinc-200">{tr('solo lectura para repos públicos')}</strong>{tr('. Se guarda en este navegador y se envía a GitHub al hacer consultas.')}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-zinc-800/70 bg-zinc-950/60 p-3 font-mono text-xs tabular-nums">
            <div>
              <div className="text-[11px] text-zinc-500">Core API</div>
              <div className="mt-0.5 text-zinc-200">
                {rateLimit.core.remaining} / {rateLimit.core.limit}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-zinc-500">Search API</div>
              <div className="mt-0.5 text-zinc-200">
                {rateLimit.search.remaining} / {rateLimit.search.limit} /min
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {initialToken ? (
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {tr('Eliminar token')}
              </button>
            ) : (
              <a
                href="https://github.com/settings/tokens/new?description=RepoPulse%20(solo%20lectura%20publica)"
                target="_blank"
                rel="noreferrer"
                className="text-xs text-indigo-400 hover:text-indigo-300 hover:underline"
              >
                {tr('Crear token clásico sin permisos extra →')}
              </a>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-zinc-800 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
              >
                {tr('Cancelar')}
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-400"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {tr('Guardar token')}
              </button>
            </div>
          </div>
        </form>
      </div>
    </dialog>
  );
}
