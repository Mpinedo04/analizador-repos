import { tr, translateLabel } from '../i18n';
import { Check, Copy, Download, Sparkles, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useSlidingIndicator } from '../hooks/useSlidingIndicator';
import {
  renderShareCardCanvas,
  type ShareCardPayload,
  type ShareCardTheme,
} from '../utils/shareCardExport';

interface ShareCardModalProps {
  payload: ShareCardPayload;
  onClose: () => void;
}

const THEMES: Array<{ key: ShareCardTheme; label: string; bg: string; border: string; accent: string }> = [
  {
    key: 'telemetry',
    get label() { return tr('Telemetría Oscura'); },
    bg: 'linear-gradient(135deg, #141326 0%, #09090f 58%, #1c1633 100%)',
    border: 'rgba(139, 92, 246, 0.45)',
    accent: '#a78bfa',
  },
  {
    key: 'neon',
    get label() { return tr('Neón Pulso'); },
    bg: 'linear-gradient(135deg, #0f172a 0%, #171036 52%, #082f49 100%)',
    border: 'rgba(56, 189, 248, 0.55)',
    accent: '#38bdf8',
  },
  {
    key: 'minimal',
    get label() { return tr('Minimalista'); },
    bg: 'linear-gradient(135deg, #18181b 0%, #09090b 100%)',
    border: 'rgba(113, 113, 122, 0.55)',
    accent: '#e4e4e7',
  },
];

const TONE_CLASS = {
  emerald: 'text-emerald-300 border-emerald-400/40 bg-emerald-500/15',
  amber: 'text-amber-300 border-amber-400/40 bg-amber-500/15',
  rose: 'text-rose-300 border-rose-400/40 bg-rose-500/15',
  indigo: 'text-indigo-300 border-indigo-400/40 bg-indigo-500/15',
} as const;

export function ShareCardModal({ payload, onClose }: ShareCardModalProps) {
  const [theme, setTheme] = useState<ShareCardTheme>('telemetry');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'unsupported'>('idle');
  const [downloaded, setDownloaded] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const themeSlider = useSlidingIndicator<HTMLDivElement>(theme);

  useLayoutEffect(() => {
    const modal = dialogRef.current;
    if (!modal) return;
    modal.showModal();
    return () => modal.close();
  }, []);

  const activeTheme = THEMES.find((t) => t.key === theme) ?? THEMES[0];

  const handleCardMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const ry = (px - 0.5) * 12;
    const rx = (0.5 - py) * 10;
    el.style.transform = `rotateX(${rx.toFixed(1)}deg) rotateY(${ry.toFixed(1)}deg)`;
    el.style.setProperty('--hx', `${(px * 100).toFixed(1)}%`);
    el.style.setProperty('--hy', `${(py * 100).toFixed(1)}%`);
  };

  const handleCardLeave = () => {
    if (cardRef.current) {
      cardRef.current.style.transform = 'rotateX(0deg) rotateY(0deg)';
    }
  };

  const handleDownloadPng = () => {
    const canvas = renderShareCardCanvas(payload, theme);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = payload.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setDownloaded(true);
      setTimeout(() => setDownloaded(false), 2200);
    }, 'image/png');
  };

  const handleCopyPng = async () => {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      setCopyState('unsupported');
      setTimeout(() => setCopyState('idle'), 2600);
      return;
    }
    const canvas = renderShareCardCanvas(payload, theme);
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setCopyState('copied');
        setTimeout(() => setCopyState('idle'), 2200);
      } catch {
        setCopyState('unsupported');
        setTimeout(() => setCopyState('idle'), 2600);
      }
    }, 'image/png');
  };

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-labelledby="share-card-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="rp-modal-anim m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-zinc-800 bg-[#101018] p-0 text-inherit shadow-2xl backdrop:bg-black/75 backdrop:backdrop-blur-sm"
    >
      <div className="p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-300">
              <Sparkles className="h-3.5 w-3.5" />
              {tr('Tarjeta visual 2× HiDPI (1200×630 PNG)')}
            </div>
            <h2 id="share-card-modal-title" className="mt-0.5 text-base font-semibold text-zinc-100">
              {tr('Exportar ficha de telemetría')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Cerrar exportador de tarjeta')}
            className="rounded-lg p-1 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Theme Switcher with sliding pill */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div
            ref={themeSlider.containerRef}
            className="relative inline-flex rounded-xl border border-zinc-800 bg-zinc-950/90 p-0.5 text-xs"
          >
            <span
              aria-hidden="true"
              className="rp-slide-pill rounded-lg bg-indigo-500/25"
              style={themeSlider.indicatorStyle}
            />
            {THEMES.map((t) => (
              <button
                key={t.key}
                type="button"
                data-slide-key={t.key}
                aria-pressed={theme === t.key}
                onClick={() => setTheme(t.key)}
                className={`relative z-10 rounded-lg px-3 py-1.5 font-medium transition-colors ${
                  theme === t.key ? 'text-indigo-100' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <span className="font-mono text-[11px] text-zinc-500">
            {tr('Mueve el ratón sobre la tarjeta')}
          </span>
        </div>

        {/* 3D Holographic Interactive Preview Card */}
        <div className="rp-holo-stage my-5 flex justify-center">
          <div
            ref={cardRef}
            onPointerMove={handleCardMove}
            onPointerLeave={handleCardLeave}
            style={{
              background: activeTheme.bg,
              borderColor: activeTheme.border,
            }}
            className="rp-holo-card w-full rounded-2xl border p-5 text-zinc-100 shadow-2xl"
          >
            <div className="rp-holo-sheen" />
            <div className="relative z-10 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div
                  className="font-mono text-[11px] font-medium"
                  style={{ color: activeTheme.accent }}
                >
                  {payload.eyebrow} · {payload.dateLabel}
                </div>
                <div className="mt-1 truncate text-xl font-bold tracking-tight text-white">
                  {payload.title}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${TONE_CLASS[payload.badgeTone]}`}
                  >
                    {payload.badge}
                  </span>
                  <span className="line-clamp-1 text-xs text-zinc-400">{payload.subtitle}</span>
                </div>
              </div>

              {payload.score !== undefined && (
                <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-full border-2 border-indigo-400/50 bg-black/30 font-mono">
                  <span className="text-xl font-bold leading-none text-white tabular-nums">
                    {payload.score}
                  </span>
                  <span className="text-[10px] text-zinc-400">/100</span>
                </div>
              )}
            </div>

            <div className="relative z-10 mt-4 grid grid-cols-3 gap-2.5">
              {payload.kpis.slice(0, 3).map((k) => (
                <div
                  key={k.label}
                  className="rounded-xl border border-white/10 bg-black/25 px-3 py-2"
                >
                  <div className="text-[11px] text-zinc-400">{k.label}</div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-zinc-100">
                    {k.value}
                  </div>
                </div>
              ))}
            </div>

            <div className="relative z-10 mt-4 space-y-2 rounded-xl border border-white/10 bg-black/25 p-3">
              {payload.bars.slice(0, 5).map((b) => (
                <div key={b.label} className="grid grid-cols-[115px_1fr_64px] items-center gap-2 text-xs">
                  <span className="truncate text-zinc-300">{b.label}</span>
                  <div className="h-2 overflow-hidden rounded-full bg-white/10">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, Math.max(3, b.pct))}%`,
                        backgroundColor: b.color,
                      }}
                    />
                  </div>
                  <span className="text-right font-mono text-[11px] tabular-nums text-zinc-300">
                    {b.valueLabel}
                  </span>
                </div>
              ))}
            </div>

            {payload.languages && payload.languages.length > 0 && (
              <div className="relative z-10 mt-3 space-y-1.5">
                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  {payload.languages.map((lang) => (
                    <span
                      key={lang.language}
                      style={{ width: `${lang.percentage}%`, backgroundColor: lang.color }}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-zinc-400">
                  {payload.languages.map((lang) => (
                    <span key={lang.language} className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: lang.color }} />
                      {translateLabel(lang.language)} {lang.percentage.toFixed(1)}%
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="font-mono text-[11px] text-zinc-500">
            {tr('100% local · sin servidor ni subida de datos')}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyPng()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-indigo-400/50 hover:text-white"
            >
              {copyState === 'copied' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  {tr('Imagen copiada')}
                </>
              ) : copyState === 'unsupported' ? (
                <span>{tr('Usa «Descargar PNG» en este navegador')}</span>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  {tr('Copiar imagen')}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400"
            >
              {downloaded ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  {tr('PNG descargado')}
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" />
                  {tr('Descargar PNG')}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
