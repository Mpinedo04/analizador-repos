import { CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RateLimitState } from '../types/github';

interface TokenModalProps {
  isOpen: boolean;
  initialToken: string;
  rateLimit: RateLimitState;
  onClose: () => void;
  onSaveToken: (token: string) => void;
}

export function TokenModal({
  isOpen,
  initialToken,
  rateLimit,
  onClose,
  onSaveToken,
}: TokenModalProps) {
  const [value, setValue] = useState(initialToken);
  const [showToken, setShowToken] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setValue(initialToken);
      setShowToken(false);
    }
  }, [isOpen, initialToken]);

  if (!isOpen) return null;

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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="token-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#111114] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 id="token-modal-title" className="text-base font-semibold text-zinc-100">
                GitHub Token (Opcional)
              </h2>
              <p className="text-xs text-zinc-400">
                Aumenta de 60 a 5.000 req/h y 30 búsquedas/min
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal"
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
              Personal Access Token (solo lectura pública)
            </label>
            <div className="relative">
              <input
                id="github-pat-input"
                type={showToken ? 'text' : 'password'}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="ghp_... o github_pat_..."
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 py-2.5 pl-3.5 pr-10 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500/40"
              />
              <button
                type="button"
                onClick={() => setShowToken((prev) => !prev)}
                aria-label={showToken ? 'Ocultar token' : 'Mostrar token'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-zinc-500 hover:text-zinc-200"
              >
                {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-3 text-xs leading-relaxed text-zinc-400">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <div className="space-y-1">
                <p className="text-zinc-300">
                  Guardado únicamente en tu navegador (<code className="text-zinc-200">localStorage</code>).
                </p>
                <p>
                  <strong className="text-zinc-200">Recomendado:</strong> crea un{' '}
                  <span className="text-zinc-200">Classic Token sin marcar ninguna casilla</span>{' '}
                  (funciona en todos los repos públicos sin errores 422), o un Fine-grained PAT con{' '}
                  <span className="text-zinc-200">Public Repositories (read-only)</span>.
                </p>
              </div>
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

          <div className="flex items-center justify-between gap-2 pt-1">
            {initialToken ? (
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Eliminar token
              </button>
            ) : (
              <a
                href="https://github.com/settings/tokens/new?description=RepoPulse%20(solo%20lectura%20publica)"
                target="_blank"
                rel="noreferrer"
                className="text-xs text-indigo-400 hover:text-indigo-300 hover:underline"
              >
                Crear Classic Token (sin scopes) →
              </a>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-zinc-800 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-400"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Guardar token
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
