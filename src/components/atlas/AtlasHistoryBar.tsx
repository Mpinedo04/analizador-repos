import { tr, locale } from '../../i18n';
import {
  ChevronLeft,
  ChevronRight,
  Flame,
  History,
  Layers,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import { useMemo, type CSSProperties } from 'react';
import { useSlidingIndicator } from '../../hooks/useSlidingIndicator';
import type { AtlasRepoModel } from '../../types/github';
import { formatBytes } from '../../utils/codeAtlas';
import { HEAT_STOPS, heatColor, type HeatReport } from '../../utils/atlasHistory';
import type { useAtlasHistory } from './useAtlasHistory';


const iconButton =
  'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-700 text-zinc-200 hover:bg-zinc-800 disabled:opacity-30';

export function AtlasHistoryBar({ state: s }: { state: ReturnType<typeof useAtlasHistory> }) {
  const formatDate = useMemo(() => new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }), [locale]);
  const lensSlider = useSlidingIndicator<HTMLDivElement>(s.lens);
  const partial = s.reports.some((r) => r.more || r.incomplete);
  const total = s.reports.reduce((n, r) => n + r.commits, 0);
  const peak = Math.max(1, ...s.timeline.sizes);
  const stamp = s.date == null ? '' : new Date(s.date).toISOString().slice(11, 16) + ' UTC';
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-zinc-800 bg-[#0c0d14] px-3 py-2 text-[11px]">
      <div
        ref={lensSlider.containerRef}
        role="group"
        aria-label={tr('Vista de tamaño')}
        className="relative inline-flex shrink-0 gap-0.5 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5"
      >
        <span
          aria-hidden="true"
          className={`rp-slide-pill ${s.lens === 'heat' ? 'bg-orange-500/20' : 'bg-indigo-500/25'}`}
          style={lensSlider.indicatorStyle}
        />
        {(
          [
            ['size', tr('Tamaño'), Layers, tr('Tamaño actual')],
            ['heat', tr('Calor · 30 d'), Flame, tr('Últimos 30 días. Hasta {0} commits por repo al abrir.', s.step)],
            [
              'history',
              tr('Evolución'),
              History,
              tr('Desde el primer commit. Hasta {0} versiones por repo en GitHub.', s.maxCuts),
            ],
          ] as const
        ).map(([key, title, Icon, hint]) => (
          <button
            type="button"
            key={key}
            data-slide-key={key}
            aria-pressed={s.lens === key}
            title={hint}
            onClick={() => {
              if (key !== s.lens) void s.open(key);
            }}
            className={`relative z-10 inline-flex items-center gap-1 rounded-md px-2 py-1.5 font-semibold transition-colors ${
              s.lens !== key
                ? 'text-zinc-400 hover:text-white'
                : key === 'heat'
                  ? 'text-orange-300'
                  : 'text-indigo-200'
            }`}
          >
            <Icon size={13} />
            {title}
          </button>
        ))}
      </div>
      {s.progress ? (
        <div role="status" className="flex items-center gap-2 text-indigo-200">
          <Loader2 className="animate-spin" size={14} />
          {s.progress}
          <button type="button" className={iconButton} onClick={s.reset} aria-label={tr('Cancelar carga')}>
            <X size={14} />
          </button>
        </div>
      ) : s.error ? (
        <div role="alert" className="flex min-w-0 flex-1 basis-52 items-center gap-2 text-amber-200">
          <span>{s.error}</span>
          <button type="button" className="underline" onClick={() => void s.open(s.lens, !!s.heat)}>
            {tr('Reintentar')}
          </button>
        </div>
      ) : s.heat ? (
        <div className="flex flex-1 basis-64 flex-wrap items-center gap-x-3 gap-y-1">
          <div className="inline-flex items-center gap-2 text-zinc-300">
            <span className="text-zinc-400">Commits</span>
            {HEAT_STOPS.map(({ label, color }) => (
              <span key={label} className="inline-flex items-center gap-1">
                <i className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                {label}
              </span>
            ))}
            {partial && <span className="text-zinc-400">{tr('Gris · sin confirmar')}</span>}
          </div>
          <span className={partial ? 'text-amber-300' : 'text-zinc-400'}>
            {total} {tr('revisados ·')} {partial ? tr('Muestra parcial') : tr('30 días completos')}
          </span>
          {s.reports.some((r) => r.more) && (
            <button
              type="button"
              className="rounded-md border border-orange-400/30 px-2 py-1 text-orange-200 hover:bg-orange-400/10"
              onClick={() => void s.open('heat', true)}
            >
              {tr('Ver')} {s.step} {tr('más por repo')}
            </button>
          )}
          {s.reports.some((r) => r.incomplete) && (
            <span className="text-amber-300">{tr('Hay commits con archivos sin listar.')}</span>
          )}
        </div>
      ) : s.last >= 0 ? (
        <div className="flex min-w-0 flex-1 basis-80 flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <button
              className={iconButton}
              type="button"
              aria-label={tr('Versión anterior')}
              onClick={() => s.seek(s.position - 1)}
              disabled={!s.position}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              aria-label={s.playing ? tr('Pausar evolución') : tr('Reproducir evolución')}
              disabled={!s.last}
              className="grid h-8 w-8 place-items-center rounded-full bg-indigo-500 text-white hover:bg-indigo-400 disabled:opacity-40"
              onClick={s.play}
            >
              {s.playing ? (
                <Pause size={15} fill="currentColor" />
              ) : s.position === s.last ? (
                <RotateCcw size={15} />
              ) : (
                <Play size={14} fill="currentColor" />
              )}
            </button>
            <button
              className={iconButton}
              type="button"
              aria-label={tr('Versión siguiente')}
              onClick={() => s.seek(s.position + 1)}
              disabled={s.position === s.last}
            >
              <ChevronRight size={14} />
            </button>
          </div>
          <div className="w-24 font-mono text-indigo-200" title={new Date(s.date).toISOString()}>
            <div className="font-semibold">{formatDate.format(s.date)}</div>
            <span className="text-[10px] text-zinc-400">{stamp}</span>
          </div>
          <select
            aria-label={tr('Velocidad de reproducción')}
            value={s.speed}
            onChange={(e) => s.setSpeed(Number(e.target.value))}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-1 py-1.5 text-zinc-200"
          >
            {[0.5, 1, 2].map((v) => (
              <option key={v} value={v}>
                {v}×
              </option>
            ))}
          </select>
          {s.last > 0 && (
            <div className="min-w-[140px] flex-1">
              <div className="relative flex h-5 items-end" style={{ gap: `min(2px, ${25 / (s.last + 1)}%)` }}>
                {s.timeline.sizes.map((size, i) => (
                  <span
                    key={s.timeline.dates[i]}
                    aria-hidden="true"
                    className={`min-w-0 flex-1 rounded-t-sm ${i === s.position ? 'bg-indigo-300' : i < s.position ? 'bg-indigo-500/60' : 'bg-zinc-700'}`}
                    style={{ height: Math.max(12, (100 * size) / peak) + '%' }}
                  />
                ))}
                <input
                  aria-label={tr('Fecha de la evolución')}
                  aria-valuetext={formatDate.format(s.date) + ' ' + stamp}
                  type="range"
                  min={0}
                  max={s.last}
                  value={s.position}
                  onChange={(e) => s.seek(Number(e.target.value))}
                  style={{ '--step-width': 100 / (s.last + 1) + '%' } as CSSProperties}
                  className="rp-atlas-time absolute inset-0 h-full w-full cursor-pointer"
                />
              </div>
              <div className="mt-0.5 flex items-center justify-between text-[10px] text-zinc-400">
                <button type="button" className="hover:text-white" onClick={() => s.seek(0)}>
                  {tr('Inicio')}
                </button>
                <span
                  className="font-mono"
                  title={tr('Suma en bytes de las últimas versiones disponibles en la muestra')}
                >
                  {s.position + 1}/{s.last + 1} · {formatBytes(s.timeline.sizes[s.position])}
                </span>
                <button type="button" className="hover:text-white" onClick={() => s.seek(s.last)}>
                  {tr('Última')}
                </button>
              </div>
            </div>
          )}
          {s.last === 0 && <span className="text-zinc-400">{tr('Una única versión')}</span>}
          {s.timeline.truncated && <span className="text-amber-300">{tr('Árbol incompleto')}</span>}
        </div>
      ) : (
        <span className="hidden text-zinc-400 lg:inline">
          {s.visible.every((r) => r.isDemo)
            ? tr('Prueba el mapa de calor y la evolución sin gastar cuota.')
            : tr('Al abrir · hasta {0} commits para Calor o {1} versiones para Evolución por repo.', s.step, s.maxCuts)}
        </span>
      )}
    </div>
  );
}

export function HeatRanking({
  repos,
  heat,
  focus,
}: {
  repos: AtlasRepoModel[];
  heat: Map<string, HeatReport>;
  focus: (repo: AtlasRepoModel, path: string) => void;
}) {
  const rows = useMemo(
    () =>
      repos
        .flatMap((repo) => {
          const report = heat.get(repo.fullName);
          if (!report) return [];
          return Array.from(report.counts).flatMap(([path, count]) => {
            const file = repo.files.get(path);
            return file?.text ? [{ repo, file, count, weight: file.size * count }] : [];
          });
        })
        .sort((a, b) => b.weight - a.weight)
        .slice(0, 5),
    [heat, repos]
  );
  return (
    <section className="border-b border-zinc-800 bg-orange-400/[0.03] p-3.5 text-[11px]">
      <h3 className="flex items-center gap-1.5 font-semibold text-orange-200">
        <Flame size={14} /> {tr('Zonas de mayor actividad')}
      </h3>
      <p className="my-1 text-zinc-400">
        {rows.length
          ? tr('Ordenadas por tamaño en bytes × commits.')
          : tr('Sin cambios detectados en el código visible.')}
      </p>
      {rows.map(({ repo, file, count }) => (
        <button
          key={repo.fullName + '/' + file.path}
          type="button"
          onClick={() => focus(repo, file.path)}
          title={repo.fullName + '/' + file.path}
          className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left hover:bg-zinc-800"
        >
          <span
            className="h-2 w-2 shrink-0 rounded-sm"
            style={{ backgroundColor: heatColor(count, false) }}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-mono text-zinc-100">{file.name}</span>
            <span className="block truncate text-[10px] text-zinc-400">
              {repo.name}/{file.dir}
            </span>
          </span>
          <span className="font-mono text-[10px] text-zinc-400">{formatBytes(file.size)}</span>
          <span className="min-w-8 text-right font-mono font-semibold text-orange-200">{count}×</span>
        </button>
      ))}
    </section>
  );
}
