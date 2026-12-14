import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  CheckCircle2,
  KeyRound,
  Radar,
  SlidersHorizontal,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface GuideSidebarProps {
  isOpen: boolean;
  onClearHistory: () => boolean;
  hasToken: boolean;
  onClose: () => void;
  onOpenTokenModal: () => void;
}

type GuideTab = 'start' | 'metrics' | 'charts';

const PILLARS = [
  {
    name: 'Absorción (30d)',
    weight: '35%',
    desc: '¿Cierran al mismo ritmo que entran tickets nuevos cada mes? ≥100% reduce la cola acumulada.',
    good: '≥ 70%',
    bad: '< 40%',
  },
  {
    name: 'Carga de PRs',
    weight: '25%',
    desc: 'Volumen de código pendiente de revisar frente al tamaño del repo.',
    good: '≤ 17/1k★',
    bad: '> 60/1k★',
  },
  {
    name: 'Carga de Issues',
    weight: '15%',
    desc: 'Bugs y peticiones abiertas reales (separados de los PRs).',
    good: '≤ 34/1k★',
    bad: '> 120/1k★',
  },
  {
    name: 'Equilibrio PR / Issue',
    weight: '15%',
    desc: 'Proporción entre PRs e issues abiertos. ≤0.5x es óptimo (100/100); >1.2x con >50 PRs activa alerta de revisión/CI.',
    good: '≤ 0.93x',
    bad: '> 1.2x*',
  },
  {
    name: 'Frescura de cola',
    weight: '10%',
    desc: 'Qué parte de la cola sigue viva. Baja cuantos más tickets lleven +60 días abandonados sin actividad.',
    good: '≤ 30% +60d',
    bad: '> 60% +60d',
  },
];

const DIAGNOSES = [
  {
    label: 'Saludable y ágil',
    hint: 'Nota ≥ 70 · Colas bajo control y sin alertas estructurales',
    style: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  },
  {
    label: 'Estable / Sin actividad reciente',
    hint: '0 abiertos y 0 entradas/salidas en 30d · Cola limpia',
    style: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  },
  {
    label: 'Activo pero congestionado',
    hint: 'Nota 40–69 · Entra algo más de lo que sale',
    style: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  },
  {
    label: 'Cuello de botella en revisión / CI',
    hint: 'Alerta prioritaria: Ratio > 1.2x y > 50 PRs (prevalece sobre la nota)',
    style: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  },
  {
    label: 'Estancado / Deuda acumulada',
    hint: 'Alerta prioritaria: +60d > 60% y absorción < 40% (prevalece sobre la nota)',
    style: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  },
  {
    label: 'Saturado',
    hint: 'Nota < 40 · Alta presión frente a la capacidad de cierre',
    style: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  },
];

export function GuideSidebar({
  isOpen,
  onClearHistory,
  hasToken,
  onClose,
  onOpenTokenModal,
}: GuideSidebarProps) {
  const [tab, setTab] = useState<GuideTab>('start');

  const [clearStatus, setClearStatus] = useState('');
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    const source = document.activeElement;
    closeRef.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[aria-modal=true]')) onClose();
    };
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', escape);
      if (source instanceof HTMLElement) source.focus({ preventScroll: true });
      setClearStatus('');
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <>
      {/* Mobile backdrop (desktop stays docked and unblocked) */}
      <div
        onClick={onClose}
        className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] lg:hidden"
        aria-hidden="true"
      />

      <aside
        aria-label="Guía rápida de RepoPulse"
        className="fixed bottom-0 right-0 top-0 z-50 flex w-[90vw] max-w-[350px] flex-col border-l border-zinc-800/90 bg-[#0d0d10]/95 backdrop-blur-md lg:sticky lg:top-[var(--nav-height)] lg:z-30 lg:h-[calc(100vh-var(--nav-height))] lg:w-[330px] lg:max-w-none lg:shrink-0 xl:w-[356px]"
      >
        {/* Header */}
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
            ref={closeRef}
            aria-label="Cerrar guía"
            className="rounded-lg p-1 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Clean 3-tab Switcher */}
        <div className="border-b border-zinc-800/80 px-3 py-2.5">
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-zinc-800/80 bg-zinc-950/80 p-1 text-[11px] font-medium">
            <button
              type="button"
              onClick={() => setTab('start')}
              className={`rounded-lg py-1.5 transition-colors ${
                tab === 'start'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Usar
            </button>
            <button
              type="button"
              onClick={() => setTab('metrics')}
              className={`rounded-lg py-1.5 transition-colors ${
                tab === 'metrics'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Métricas
            </button>
            <button
              type="button"
              onClick={() => setTab('charts')}
              className={`rounded-lg py-1.5 transition-colors ${
                tab === 'charts'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Gráfica y API
            </button>
          </div>
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 text-xs leading-relaxed text-zinc-300">
          {tab === 'start' && (
            <div className="mb-3 rounded-xl bg-indigo-500/10 p-3.5">
              <strong className="text-indigo-200">¿Qué ha cambiado?</strong>
              <p className="my-2">Este navegador guarda las dos últimas mediciones completas de cada repositorio y consulta del bot. Los ejemplos son simulados. Borrar el historial conserva las listas, el token y la caché.</p>
              <button type="button" className="rp-control" onClick={() => {
                if (window.confirm('¿Borrar todas las mediciones de cambios de este navegador?')) {
                  setClearStatus(onClearHistory() ? 'Historial borrado.' : 'No se pudo borrar el historial.');
                }
              }}>Borrar historial de cambios</button>
              <p role="status">{clearStatus}</p>
            </div>
          )}
          {tab === 'start' && (
            <div className="space-y-3.5">
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5">
                <div className="flex items-center gap-2 font-semibold text-zinc-100">
                  <span className="flex h-5 w-5 items-center justify-center rounded-md bg-indigo-500/20 font-mono text-[11px] text-indigo-300">
                    1
                  </span>
                  <Radar className="h-3.5 w-3.5 text-indigo-400" />
                  <span>Analiza cualquier repo</span>
                </div>
                <p className="mt-2 text-[11px] text-zinc-400">
                  Pega una URL de GitHub o escribe{' '}
                  <code className="text-zinc-200">owner/repo</code>. Los últimos que mires
                  quedan en <strong className="text-zinc-200">Recientes</strong> y en la URL.
                </p>
                <p className="mt-1.5 text-[11px] text-zinc-500">
                  <Sparkles className="mr-1 inline h-3 w-3 text-indigo-400" />
                  Los ejemplos marcados como <strong className="text-zinc-300">Demo</strong> usan datos ficticios.
                </p>
              </div>

              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5">
                <div className="flex items-center gap-2 font-semibold text-zinc-100">
                  <span className="flex h-5 w-5 items-center justify-center rounded-md bg-emerald-500/20 font-mono text-[11px] text-emerald-300">
                    2
                  </span>
                  <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Detecta el freno y simula</span>
                </div>
                <p className="mt-2 text-[11px] text-zinc-400">
                  Consulta el freno principal y la mayor fortaleza del repo. Pulsa{' '}
                  <strong className="text-indigo-300">Simular mejora</strong> para
                  ver cuántos puntos subiría el repo.
                </p>
              </div>

              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5">
                <div className="flex items-center gap-2 font-semibold text-zinc-100">
                  <span className="flex h-5 w-5 items-center justify-center rounded-md bg-sky-500/20 font-mono text-[11px] text-sky-300">
                    3
                  </span>
                  <BarChart3 className="h-3.5 w-3.5 text-sky-400" />
                  <span>Explora perfiles y compara</span>
                </div>
                <p className="mt-2 text-[11px] text-zinc-400">
                  En <strong className="text-zinc-200">Usuario / Org</strong> eliges qué repos
                  analizar juntos. Abre una radiografía y vuelve al Radar sin perder los filtros. En{' '}
                  <strong className="text-zinc-200">Comparador</strong> puedes ordenar por evolución, comparar dos proyectos cara a cara y guardar listas.
                </p>
              </div>

              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5">
                <div className="flex items-center gap-2 font-semibold text-zinc-100">
                  <span className="flex h-5 w-5 items-center justify-center rounded-md bg-purple-500/20 font-mono text-[11px] text-purple-300">
                    4
                  </span>
                  <Bot className="h-3.5 w-3.5 text-purple-400" />
                  <span>Monitoriza bots y agentes</span>
                </div>
                <p className="mt-2 text-[11px] text-zinc-400">
                  En <strong className="text-zinc-200">Monitor Bot</strong> rastreas bots como{' '}
                  <code className="text-zinc-200">autocraft-bot[bot]</code> en cualquier rango
                  personalizado, eligiendo exactamente qué repos de la org analizar (o en automático):
                  evalúa el <strong className="text-emerald-300">Saneamiento del Backlog</strong>{' '}
                  (excluyendo lotes temporales como <code className="text-zinc-200">Integration batch</code>),
                  su ruta animada entre repos, PRs reales e issues solucionados.
                </p>
              </div>
            </div>
          )}

          {tab === 'metrics' && (
            <div className="space-y-4">
              {/* Traffic light */}
              <div className="flex items-center justify-between rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3 py-2 text-[11px]">
                <span className="font-medium text-zinc-400">Nota 0–100:</span>
                <div className="flex items-center gap-2 font-mono">
                  <span className="text-emerald-400">≥70 bien</span>
                  <span className="text-amber-400">40–69 ojo</span>
                  <span className="text-rose-400">&lt;40 mal</span>
                </div>
              </div>

              {/* 5 Pillars with plain-Spanish meaning */}
              <div>
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
                  <Activity className="h-3.5 w-3.5 text-emerald-400" />
                  Los 5 pilares (qué significa cada uno)
                </div>
                <div className="divide-y divide-zinc-800/70 overflow-hidden rounded-xl border border-zinc-800/80 bg-zinc-950/60">
                  {PILLARS.map((p) => (
                    <div key={p.name} className="px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-zinc-100">
                          {p.name}{' '}
                          <span className="font-mono text-[10px] text-zinc-500">
                            {p.weight}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px]">
                          <span className="text-emerald-300">{p.good}</span>
                          <span className="mx-1 text-zinc-600">·</span>
                          <span className="text-rose-300">{p.bad}</span>
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                        {p.desc}
                      </p>
                    </div>
                  ))}
                </div>
                <p className="mt-1.5 text-[10px] text-zinc-500">
                  Base mínima de <code className="text-zinc-300">100★</code> en repos pequeños.
                  Pulsa <strong className="text-zinc-300">Ver fórmulas</strong> en la app para
                  ver el cálculo exacto.
                </p>
              </div>

              {/* Diagnoses compact */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-zinc-200">Diagnósticos</div>
                {DIAGNOSES.map((d) => (
                  <div
                    key={d.label}
                    className="rounded-lg border border-zinc-800/70 bg-zinc-950/40 px-2.5 py-2"
                  >
                    <span
                      className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold ${d.style}`}
                    >
                      {d.label}
                    </span>
                    <p className="mt-1 text-[11px] text-zinc-400">{d.hint}</p>
                  </div>
                ))}
              </div>

              {/* Quick glossary */}
              <div className="space-y-1.5 rounded-xl border border-zinc-800/70 bg-zinc-950/50 p-3 text-[11px] text-zinc-400">
                <div className="font-semibold text-zinc-200">Glosario rápido</div>
                <div>
                  <strong className="text-zinc-200">Entradas / Salidas:</strong> creados vs.
                  todos los cerrados (Salidas <strong className="text-zinc-300">incluye</strong>{' '}
                  PRs mergeados y rechazados).
                </div>
                <div>
                  <strong className="text-zinc-200">PRs mergeados:</strong> solo los PRs
                  aceptados e integrados dentro de Salidas.
                </div>
                <div>
                  <strong className="text-zinc-200">Presión pond.:</strong> PRs pesan ×2 (el
                  código sin revisar acumula conflictos).
                </div>
                <div>
                  <strong className="text-zinc-200">Bus Factor:</strong> &gt;70% en top 2
                  autores = alta dependencia de 1–2 personas.
                </div>
              </div>
            </div>
          )}

          {tab === 'charts' && (
            <div className="space-y-4">
              {/* Token & GraphQL status */}
              <div
                className={`rounded-xl border p-3.5 ${
                  hasToken
                    ? 'border-emerald-500/30 bg-emerald-500/[0.06]'
                    : 'border-indigo-500/30 bg-indigo-500/[0.06]'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                  {hasToken ? (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      <span>Token activo · GraphQL 100%</span>
                    </>
                  ) : (
                    <>
                      <Zap className="h-4 w-4 text-indigo-400" />
                      <span>Desbloquea historial completo</span>
                    </>
                  )}
                </div>
                <p className="mt-1.5 text-[11px] text-zinc-400">
                  {hasToken ? (
                    <>
                      Tienes <strong className="text-zinc-200">5.000 pts/h</strong> en{' '}
                      <strong className="text-emerald-300">GraphQL</strong> (y 30 req/min en
                      Search REST): cobertura total del mes y desde creación (~2 pts por gráfica,
                      caché 15m).
                    </>
                  ) : (
                    <>
                      Sin token solo hay <strong className="text-zinc-200">60 req/h</strong> (10
                      req/min en Search REST) y muestra reciente. Añade un{' '}
                      <strong className="text-zinc-200">Classic Token sin scopes</strong> para
                      activar GraphQL (100% cobertura incluso en repos de 10.000+ tickets/mes).
                    </>
                  )}
                </p>
                <button
                  type="button"
                  onClick={onOpenTokenModal}
                  className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-indigo-500/40 hover:text-indigo-200"
                >
                  <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
                  {hasToken ? 'Gestionar GitHub Token' : 'Configurar GitHub Token'}
                </button>
              </div>

              {/* Chart views */}
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5 space-y-1.5 text-[11px] text-zinc-400">
                <div className="font-semibold text-zinc-200">Evolución en la radiografía</div>
                <p>
                  <strong className="text-zinc-200">Métricas brutas:</strong>{' '}
                  evolución de PRs e issues abiertos reales.
                </p>
                <p>
                  <strong className="text-zinc-200">Salud (0–100, por defecto):</strong> nota total + pilares
                  (pulsa cada chip para ocultar o mostrar líneas).
                </p>
                <p>
                  <strong className="text-zinc-200">Flujo por tramo:</strong> barras de entradas
                  vs. salidas en el periodo elegido (muestra sombreado ámbar si falta cobertura).
                </p>
                <p>
                  En <strong className="text-violet-200">Eventos de PRs</strong> la línea azul muestra
                  la cola estimada y las barras separan entradas, merges y cierres sin merge.
                  Pulsa un día o usa las flechas. Con token, elige la fecha final y pulsa
                  «Investigar» para consultar los cierres de ese día. Puedes excluir los PRs
                  de integración y comprobar si cambia el balance.
                </p>
                <p>
                  Los puntos blancos señalan cambios de ritmo. Se comparan las entradas y
                  los cierres con los siete días completos anteriores, y los cierres sin
                  merge con el día anterior. El detalle identifica la mayor concentración
                  de al menos diez cierres en cinco minutos. Una coincidencia con un lote
                  o un cambio de CI es una pista. Comprueba los enlaces a los PRs.
                </p>
                <p>
                  <strong className="text-zinc-200">Saneamiento del Backlog (Monitor Bot):</strong>{' '}
                  apila <span className="text-emerald-300">Mergeados reales</span> +{' '}
                  <span className="text-slate-300">Cerrados sin merge</span> para cuadrar 1:1 con
                  la curva de cola acumulada (excluyendo lotes de <code className="text-zinc-300">Integration batch</code>).
                </p>
              </div>

              {/* Why straight lines? */}
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5 space-y-1.5 text-[11px] text-zinc-400">
                <div className="font-semibold text-zinc-200">¿Por qué una línea va recta?</div>
                <p>
                  <strong className="text-zinc-200">Equilibrio en 100:</strong> es buena señal —
                  el ratio PR/Issue estuvo óptimo (<code className="text-zinc-300">≤0.5x</code>).
                </p>
                <p>
                  <strong className="text-zinc-200">Frescura en 100:</strong> no hay tickets
                  abiertos sin actividad desde hace +60 días (o el repo tiene menos de 60 días).
                </p>
                <p>
                  <strong className="text-zinc-200">Zona ámbar (sin token):</strong> fechas fuera
                  de la muestra reciente (tanto en líneas como en Flujo por tramo); conecta tu
                  token para verlas al 100%.
                </p>
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
