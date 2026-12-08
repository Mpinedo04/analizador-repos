import {
  Activity,
  BookOpen,
  Gauge,
  KeyRound,
  Radar,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from 'lucide-react';

interface GuideSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenTokenModal: () => void;
}

const PILLAR_GUIDE = [
  { name: 'Absorción (30d)', weight: '35%', good: '≥ 85%', bad: '< 50%' },
  { name: 'Carga de PRs', weight: '25%', good: '< 18 / 1k★', bad: '> 45 / 1k★' },
  { name: 'Carga de Issues', weight: '15%', good: '< 35 / 1k★', bad: '> 85 / 1k★' },
  { name: 'Equilibrio PR/Issue', weight: '15%', good: '≤ 0.5x', bad: '> 1.2x' },
  { name: 'Frescura (+60d)', weight: '10%', good: '< 30% est.', bad: '> 60% est.' },
];

const DIAGNOSIS_GUIDE = [
  {
    label: 'Saludable y ágil',
    rule: 'Nota ≥ 75',
    desc: 'Ritmo de cierre sano y colas bajo control.',
    style: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  },
  {
    label: 'Activo pero congestionado',
    rule: 'Nota 50–74',
    desc: 'Hay actividad, pero los tickets entran algo más rápido de lo que salen.',
    style: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  },
  {
    label: 'Cuello de botella en revisión / CI',
    rule: 'Ratio > 1.2 y > 50 PRs',
    desc: 'Contribuciones atascadas esperando revisión o CI.',
    style: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  },
  {
    label: 'Estancado / Deuda acumulada',
    rule: '+60d > 60% y abs. < 40%',
    desc: 'Cola vieja sin respuesta y muy pocos cierres mensuales.',
    style: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  },
  {
    label: 'Saturado',
    rule: 'Nota < 50',
    desc: 'Alta presión de cola frente a la capacidad de cierre actual.',
    style: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  },
];

export function GuideSidebar({
  isOpen,
  onClose,
  onOpenTokenModal,
}: GuideSidebarProps) {
  if (!isOpen) return null;

  return (
    <>
      {/* Mobile subtle backdrop (desktop stays unblocked so user interacts freely) */}
      <div
        onClick={onClose}
        className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] lg:hidden"
        aria-hidden="true"
      />

      <aside
        aria-label="Guía rápida de RepoPulse"
        className="fixed bottom-0 right-0 top-[57px] z-50 flex w-[90vw] max-w-[360px] flex-col border-l border-zinc-800/90 bg-[#0d0d10]/95 backdrop-blur-md lg:sticky lg:top-[57px] lg:z-30 lg:h-[calc(100vh-57px)] lg:w-[340px] lg:max-w-none lg:shrink-0 xl:w-[370px]"
      >
        {/* Panel Header */}
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-4 py-3">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-indigo-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
              Guía rápida
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar guía"
            className="rounded-lg p-1 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4 text-xs leading-relaxed text-zinc-300">
          {/* 1. Cómo usar */}
          <section className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
              <Radar className="h-3.5 w-3.5 text-indigo-400" />
              1. Cómo usar la app
            </h3>
            <ul className="space-y-1.5 text-zinc-400">
              <li>
                <strong className="text-zinc-200">Datos reales vs. Demo:</strong> pega una URL
                o <code className="text-zinc-200">owner/repo</code> y pulsa{' '}
                <strong className="text-zinc-200">Analizar</strong> (o un preset). Solo usa
                datos ficticios si pulsas{' '}
                <span className="inline-flex items-center gap-0.5 text-indigo-300">
                  <Sparkles className="h-3 w-3" />
                  Demo
                </span>
                .
              </li>
              <li>
                <strong className="text-zinc-200">Radiografía:</strong> análisis individual,{' '}
                <strong className="text-zinc-200">gráfica de líneas temporal</strong> (24h,
                3d, 1 sem, 1 mes o desde creación con líneas activables) y{' '}
                <span className="inline-flex items-center gap-0.5 text-zinc-200">
                  <SlidersHorizontal className="h-3 w-3 text-indigo-400" />
                  Simulador What-If
                </span>
                .
              </li>
              <li>
                <strong className="text-zinc-200">Comparador &amp; Org:</strong> compara varios
                repos o escanea una org (ej. <code className="text-zinc-200">storytold</code>),
                cambia métricas en la gráfica y guarda tus listas.
              </li>
            </ul>
          </section>

          <div className="h-px bg-zinc-800/80" />

          {/* 2. Los 5 Pilares */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                <Activity className="h-3.5 w-3.5 text-emerald-400" />
                2. Índice de Salud (0–100)
              </h3>
              <div className="flex items-center gap-1.5 text-[10px] text-zinc-400">
                <span className="text-emerald-400">≥70</span>·
                <span className="text-amber-400">40-69</span>·
                <span className="text-rose-400">&lt;40</span>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-zinc-950/60">
              <div className="grid grid-cols-[1fr_auto_auto] gap-2 border-b border-zinc-800/80 px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                <span>Pilar</span>
                <span className="text-right text-emerald-400/90">Bien</span>
                <span className="text-right text-rose-400/90">Mal</span>
              </div>
              <div className="divide-y divide-zinc-800/60">
                {PILLAR_GUIDE.map((p) => (
                  <div
                    key={p.name}
                    className="grid grid-cols-[1fr_auto_auto] items-center gap-2 px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0 truncate text-zinc-200">
                      {p.name}{' '}
                      <span className="font-mono text-[10px] text-zinc-500">{p.weight}</span>
                    </div>
                    <span className="font-mono text-[10px] text-emerald-300">{p.good}</span>
                    <span className="font-mono text-[10px] text-rose-300">{p.bad}</span>
                  </div>
                ))}
              </div>
            </div>
            <p className="text-[11px] text-zinc-500">
              En repos pequeños (&lt;100★) se usa una base mínima de <code className="text-zinc-300">100★</code> para evitar distorsiones.
            </p>
          </section>

          <div className="h-px bg-zinc-800/80" />

          {/* 3. Diagnósticos */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-zinc-100">
              3. Cómo leer los diagnósticos
            </h3>
            <div className="space-y-2">
              {DIAGNOSIS_GUIDE.map((d) => (
                <div
                  key={d.label}
                  className="rounded-xl border border-zinc-800/70 bg-zinc-950/50 p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${d.style}`}
                    >
                      {d.label}
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500">{d.rule}</span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-zinc-400">{d.desc}</p>
                </div>
              ))}
            </div>
          </section>

          <div className="h-px bg-zinc-800/80" />

          {/* 4. Otras métricas */}
          <section className="space-y-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
              <Users className="h-3.5 w-3.5 text-sky-400" />
              4. Señales de riesgo extra
            </h3>
            <div className="space-y-1.5 text-[11px] text-zinc-400">
              <p>
                <strong className="text-zinc-200">Presión ponderada:</strong>{' '}
                <code className="text-zinc-300">(PRs×2 + Issues)/1k★</code>. Los PRs pesan el
                doble porque el código pendiente genera conflictos de merge.
              </p>
              <p>
                <strong className="text-zinc-200">Balance neto (30d):</strong> negativo (
                <span className="font-mono text-emerald-400">-X</span>) indica que limpian cola;
                positivo (<span className="font-mono text-amber-400">+X</span>) que crece.
              </p>
              <p>
                <strong className="text-zinc-200">Bus Factor:</strong> sobre los últimos 50
                commits. Si 1–2 personas superan el{' '}
                <span className="font-mono text-amber-300">70%</span>, hay dependencia crítica.
              </p>
            </div>
          </section>

          <div className="h-px bg-zinc-800/80" />

          {/* 5. FAQ de la gráfica */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-zinc-100">
              5. ¿Por qué una línea puede ir recta?
            </h3>
            <ul className="space-y-1.5 text-[11px] text-zinc-400">
              <li>
                <strong className="text-zinc-200">Equilibrio en 100:</strong> significa buena
                salud — mientras haya ≤ 1 PR por cada 2 issues (<code className="text-zinc-300">≤0.5x</code>), obtiene el máximo.
              </li>
              <li>
                <strong className="text-zinc-200">Frescura en 100:</strong> en repos con menos
                de 60 días de vida es imposible acumular tickets +60d sin actividad.
              </li>
              <li>
                <strong className="text-zinc-200">Zona sombreada ámbar:</strong> fechas
                anteriores a la muestra cargada; pulsa{' '}
                <strong className="text-indigo-300">Ampliar historial</strong> para traer más
                eventos.
              </li>
            </ul>
          </section>

          <div className="h-px bg-zinc-800/80" />

          {/* 6. API y Token */}
          <section className="space-y-2 rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
              <Gauge className="h-3.5 w-3.5 text-amber-400" />
              6. Cuota API y caché (15m)
            </h3>
            <p className="text-[11px] text-zinc-400">
              Sin token: <span className="font-mono text-zinc-200">60 req/h</span> y{' '}
              <span className="font-mono text-zinc-200">10 búsquedas/min</span> (cada repo usa
              ~5–6 búsquedas para separar issues y PRs reales). Los resultados se cachean{' '}
              <strong className="text-zinc-200">15 min</strong> en tu navegador.
            </p>
            <button
              type="button"
              onClick={onOpenTokenModal}
              className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] font-medium text-indigo-300 transition-colors hover:bg-indigo-500/20"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Configurar GitHub Token (5.000 req/h)
            </button>
          </section>
        </div>
      </aside>
    </>
  );
}
