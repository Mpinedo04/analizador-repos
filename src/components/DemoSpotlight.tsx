import { tr, translateLabel, locale } from '../i18n';
import { ArrowRight, GitMerge, GitPullRequest, RadioTower, Sparkles } from 'lucide-react';
import { useMemo } from 'react';
import { handleGlowPointerMove } from '../hooks/useSlidingIndicator';
import { buildDemoAtlasFamily } from '../data/demoAtlasData';
import { getDemoRepoAnalysis, getDemoOrgAnalyses } from '../data/demoData';
import { getRepoChange } from '../services/snapshots';
import type { AppMode } from '../types/github';
import { buildDemoBotMonitorReport, getPresetWindowMs } from '../utils/botMonitor';
import { formatExactInt, getLanguageBreakdown, mergeRepoLanguages } from '../utils/codeAtlas';
import { getScoreTone } from '../utils/healthScore';
import { ScoreChange } from './Changes';
import { ScoreDial } from './ScoreDial';

const examples = {
  radiography: {
    get title() { return tr('¿Por qué ha bajado la nota?'); },
    get text() { return tr('Hay más PRs en espera y el equipo cierra menos de la mitad de lo que entra. Explora el peso de cada cambio y simula una mejora.'); },
    get link() { return tr('Ver radiografía de ejemplo'); },
    label: 'storytold/craft-anything',
  },
  profile: {
    get title() { return tr('¿Dónde se concentra el trabajo?'); },
    get text() { return tr('Explora el Radar de Atención de Storytold para ver qué proyectos concentran los cierres y cuáles comparten desarrolladores.'); },
    get link() { return tr('Explorar el Radar'); },
    label: 'storytold',
  },
  comparator: {
    get title() { return tr('¿Qué proyecto necesita más atención?'); },
    get text() { return tr('Compara los cinco repositorios de Storytold y descubre cómo cambian de posición al ordenar por salud, absorción o carga de trabajo.'); },
    get link() { return tr('Ver comparativa de ejemplo'); },
    label: 'storytold',
  },
  bot: {
    get title() { return tr('¿Ayuda el bot a reducir la cola?'); },
    get text() { return tr('Sigue la ruta de AutoCraft entre proyectos y compara las entradas y los cierres antes y después de su llegada.'); },
    get link() { return tr('Ver informe de ejemplo'); },
    label: 'autocraft-bot[bot]',
  },
  atlas: {
    get title() { return tr('¿De qué está hecho cada proyecto?'); },
    get text() { return tr('Compara cinco repos de Storytold en 2D y 3D. Localiza los archivos más activos o reproduce la evolución de los proyectos.'); },
    get link() { return tr('Explorar mapa de ejemplo'); },
    label: '5 repos · storytold',
  },
};

function ExampleChange() {
  const change = getRepoChange(getDemoRepoAnalysis(examples.radiography.label));
  if (!change) return null;
  const { prior, current, delta, before, after } = change;
  const percent = (n: number) => n.toLocaleString(locale) + '%';
  return (
    <div className="rp-example-change">
      <ScoreDial score={after.globalScore} />
      <table className="w-full text-right font-mono text-sm">
        <thead className="font-sans text-xs text-zinc-400">
          <tr>
            <th className="text-left font-medium">{tr('Medición')}</th>
            <th className="font-medium">{tr('Hace 7 días')}</th>
            <th className="font-medium">{tr('Hoy')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[.075]">
          <tr>
            <th scope="row" className="py-2.5 text-left font-sans font-medium">
              {tr('Salud')} <ScoreChange delta={delta} />
            </th>
            <td className="text-zinc-400">{before.globalScore}</td>
            <td className="font-semibold text-amber-300">{after.globalScore}</td>
          </tr>
          <tr>
            <th scope="row" className="py-2.5 text-left font-sans font-medium">
              {tr('PRs abiertos')}
            </th>
            <td className="text-zinc-400">{prior.openPrs}</td>
            <td>{current.openPrs}</td>
          </tr>
          <tr>
            <th scope="row" className="py-2.5 text-left font-sans font-medium">
              {tr('Absorción')}
            </th>
            <td className="text-zinc-400">{percent(before.derived.absorptionRate30d)}</td>
            <td>{percent(after.derived.absorptionRate30d)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function ExampleBars({ profile }: { profile: boolean }) {
  const repos = getDemoOrgAnalyses('storytold');
  const total = repos.reduce((sum, item) => sum + (item.metrics?.closed30d ?? 0), 0);
  const rows = repos
    .map((repo) => ({
      label: repo.metadata?.name,
      value: profile
        ? Math.round(((repo.metrics?.closed30d ?? 0) * 100) / total)
        : (repo.health?.globalScore ?? 0),
    }))
    .sort((a, b) => b.value - a.value);
  return (
    <div className="space-y-2.5">
      <p className="text-xs font-medium text-zinc-400">
        {profile ? tr('Reparto de cierres · 30 días') : tr('Índice de salud · sobre 100')}
      </p>
      {rows.map(({ label, value }) => (
        <div
          key={label}
          className="grid grid-cols-[7.5rem_1fr_2.25rem] items-center gap-2 font-mono text-xs"
        >
          <span>{label}</span>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full"
              style={{
                background: profile
                  ? '#73d6ef'
                  : getScoreTone(value) === 'emerald'
                    ? '#53d8b3'
                    : '#ffb75a',
                width: value + '%',
              }}
            />
          </div>
          <span className="text-right">
            {value}
            {profile ? '%' : ''}
          </span>
        </div>
      ))}
    </div>
  );
}

function ExampleBot() {
  const totals = useMemo(() => {
    const { fromMs, toMs } = getPresetWindowMs('30d');
    return buildDemoBotMonitorReport(fromMs, toMs).totals;
  }, []);
  const stats = [
    [GitPullRequest, tr('PRs creados'), totals.prsCreated, '#a8a0ff'],
    [GitMerge, tr('Fusionados'), totals.prsMerged, '#59dfba'],
    [RadioTower, 'Repos', totals.reposVisited, '#75c6ff'],
  ] as const;
  return (
    <div>
      <p className="mb-4 text-xs text-zinc-400">{tr('Actividad de ejemplo · 30 días')}</p>
      <div className="grid grid-cols-3">
        {stats.map(([Icon, label, value, color]) => (
          <div key={label} className="flex flex-col gap-1">
            <Icon style={{ color }} size={20} />
            <strong className="font-mono text-2xl">{value}</strong>
            <span className="text-xs text-zinc-300">{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ExampleAtlas() {
  const summary = useMemo(() => {
    const family = buildDemoAtlasFamily();
    const merged = mergeRepoLanguages(family, 'lines');
    const maxLines = Math.max(1, ...family.map((r) => r.dirs.get('')?.lines ?? 0));
    const rows = family
      .map((repo) => {
        const root = repo.dirs.get('')!;
        const { stats } = getLanguageBreakdown(root, 'lines');
        return {
          name: repo.name,
          lines: root.lines,
          pctOfMax: Math.max(8, Math.round((root.lines / maxLines) * 100)),
          langs: stats.slice(0, 4),
        };
      })
      .sort((a, b) => b.lines - a.lines);
    return {
      rows,
      totalLines: merged.totalLines,
      topLangs: merged.stats.slice(0, 4),
    };
  }, []);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-zinc-400">{tr('Líneas exactas · escala compartida')}</span>
        <span className="font-mono text-emerald-300">
          {formatExactInt(summary.totalLines)} {tr('líneas')}
        </span>
      </div>
      {summary.rows.map((row) => (
        <div
          key={row.name}
          className="grid grid-cols-[7.5rem_1fr_3.75rem] items-center gap-2 font-mono text-xs"
        >
          <span className="truncate text-zinc-200">{row.name}</span>
          <div className="h-2 overflow-hidden rounded-full bg-white/10">
            <div className="flex h-full overflow-hidden rounded-full" style={{ width: `${row.pctOfMax}%` }}>
              {row.langs.map((l) => (
                <div
                  key={l.language}
                  style={{
                    width: `${Math.max(4, l.percentage)}%`,
                    backgroundColor: l.color,
                  }}
                />
              ))}
            </div>
          </div>
          <span className="text-right tabular-nums text-zinc-300">
            {formatExactInt(row.lines)}
          </span>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px] text-zinc-400">
        {summary.topLangs.map((lang) => (
          <span key={lang.language} className="inline-flex items-center gap-1.5 font-mono">
            <span
              className="h-2 w-2 rounded-sm"
              style={{ backgroundColor: lang.color }}
            />
            {translateLabel(lang.language)} {lang.percentage.toFixed(0)}%
          </span>
        ))}
      </div>
    </div>
  );
}

export function DemoSpotlight({ mode, onOpen }: { mode: AppMode; onOpen: () => void }) {
  const item = examples[mode];
  return (
    <section
      onPointerMove={handleGlowPointerMove}
      className="rp-example rp-glow-card"
    >
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#c2afff]">
            <Sparkles size={15} /> {tr('Demo sin conexión')}
          </span>
          <span className="text-zinc-500">/</span>
          <span className="font-mono text-zinc-400">{item.label}</span>
        </div>
        <h2>{item.title}</h2>
        <p>{item.text}</p>
        <button type="button" className="rp-control mt-4" onClick={onOpen}>
          {item.link}
          <ArrowRight size={15} />
        </button>
      </div>
      <div className="rp-example-data">
        {mode === 'radiography' ? (
          <ExampleChange />
        ) : mode === 'bot' ? (
          <ExampleBot />
        ) : mode === 'atlas' ? (
          <ExampleAtlas />
        ) : (
          <ExampleBars profile={mode === 'profile'} />
        )}
      </div>
    </section>
  );
}
