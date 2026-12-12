import { ArrowRight, GitMerge, GitPullRequest, RadioTower, Sparkles } from 'lucide-react';
import { useMemo } from 'react';
import { getDemoRepoAnalysis, getDemoOrgAnalyses } from '../data/demoData';
import { getRepoChange } from '../services/snapshots';
import type { AppMode } from '../types/github';
import { buildDemoBotMonitorReport, getPresetWindowMs } from '../utils/botMonitor';
import { getScoreTone } from '../utils/healthScore';
import { ScoreChange } from './Changes';
import { ScoreDial } from './ScoreDial';

const examples = {
  radiography: {
    title: '¿Por qué ha bajado la nota?',
    text: 'Hay más PRs en espera y el equipo cierra menos de la mitad de lo que entra. Explora el peso de cada cambio y simula una mejora.',
    link: 'Ver radiografía de ejemplo',
    label: 'storytold/craft-anything',
  },
  profile: {
    title: '¿Dónde se concentra el trabajo?',
    text: 'Explora el Radar de Atención de Storytold para ver qué proyectos concentran los cierres y cuáles comparten desarrolladores.',
    link: 'Explorar el Radar',
    label: 'storytold',
  },
  comparator: {
    title: '¿Qué proyecto necesita más atención?',
    text: 'Compara los cinco repositorios de Storytold y descubre cómo cambian de posición al ordenar por salud, absorción o carga de trabajo.',
    link: 'Ver comparativa de ejemplo',
    label: 'storytold',
  },
  bot: {
    title: '¿Ayuda el bot a reducir la cola?',
    text: 'Sigue la ruta de AutoCraft entre proyectos y compara las entradas y los cierres antes y después de su llegada.',
    link: 'Ver informe de ejemplo',
    label: 'autocraft-bot[bot]',
  },
};

function ExampleChange() {
  const change = getRepoChange(getDemoRepoAnalysis(examples.radiography.label));
  if (!change) return null;
  const { prior, current, delta, before, after } = change;
  const percent = (n: number) => n.toLocaleString('es-ES') + '%';
  return (
    <div className="rp-example-change">
      <ScoreDial score={after.globalScore} />
      <table className="w-full text-right font-mono text-sm">
        <thead className="font-sans text-xs text-zinc-400">
          <tr>
            <th className="text-left font-medium">Medición</th>
            <th className="font-medium">Hace 7 días</th>
            <th className="font-medium">Hoy</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[.075]">
          <tr>
            <th scope="row" className="py-2.5 text-left font-sans font-medium">
              Salud <ScoreChange delta={delta} />
            </th>
            <td className="text-zinc-400">{before.globalScore}</td>
            <td className="font-semibold text-amber-300">{after.globalScore}</td>
          </tr>
          <tr>
            <th scope="row" className="py-2.5 text-left font-sans font-medium">
              PRs abiertos
            </th>
            <td className="text-zinc-400">{prior.openPrs}</td>
            <td>{current.openPrs}</td>
          </tr>
          <tr>
            <th scope="row" className="py-2.5 text-left font-sans font-medium">
              Absorción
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
        {profile ? 'Reparto de cierres · 30 días' : 'Índice de salud · sobre 100'}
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
    [GitPullRequest, 'PRs creados', totals.prsCreated, '#a8a0ff'],
    [GitMerge, 'Fusionados', totals.prsMerged, '#59dfba'],
    [RadioTower, 'Repos', totals.reposVisited, '#75c6ff'],
  ] as const;
  return (
    <div>
      <p className="mb-4 text-xs text-zinc-400">Actividad de ejemplo · 30 días</p>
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

export function DemoSpotlight({ mode, onOpen }: { mode: AppMode; onOpen: () => void }) {
  const item = examples[mode];
  return (
    <section className="rp-example">
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#c2afff]">
            <Sparkles size={15} /> Demo sin conexión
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
        ) : (
          <ExampleBars profile={mode === 'profile'} />
        )}
      </div>
    </section>
  );
}
