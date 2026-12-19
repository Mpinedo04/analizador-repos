import { tr } from '../i18n';
import {
  ArrowLeft, ArrowRight, BookOpen, BookOpenText, ChevronDown, ChevronRight, CirclePlay, ExternalLink,
  Gauge, GitPullRequest, History, KeyRound, Trash2, X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { getSections } from '../data/sections';
import type { AppMode } from '../types/github';
import { PILLAR_WEIGHTS } from '../utils/healthScore';

interface GuideSidebarProps {
  mode: AppMode;
  onNavigate: (mode: AppMode) => void;
  onClearHistory: () => boolean;
  hasToken: boolean;
  onClose: () => void;
  onOpenTokenModal: () => void;
}

const getHelp = () => [
  ['events', tr('¿Por qué bajaron los PRs?'), GitPullRequest],
  ['score', tr('¿Cómo se calcula la nota?'), Gauge],
  ['history', tr('Historial de cambios'), History],
  ['token', tr('Token y cuota de GitHub'), KeyRound],
] as const;

type Topic = AppMode | ReturnType<typeof getHelp>[number][0];
type ModeGuide = {
  summary: string;
  steps: ReactNode[];
  details: [string, ReactNode][];
  demo: string;
};

const getGuides = (): Record<AppMode, ModeGuide> => ({
  radiography: {
    summary: tr('Revisa la salud de un repo e investiga caídas de PRs.'),
    steps: [
      <>{tr('Pega la URL del repo o escribe')} <code>{tr('usuario/repo')}</code> {tr('y pulsa')} <strong>{tr('Analizar')}</strong>.</>,
      <>{tr('En')} <strong>{tr('Resumen')}</strong>{tr(', busca el freno principal. En')} <strong>{tr('Pilares')}</strong>{tr(', mira cuánto pesa en la nota.')}</>,
      <>{tr('Abre el')} <strong>{tr('Simulador')}</strong> {tr('para probar cambios sin alterar el informe real.')}</>,
    ],
    details: [
      [tr('¿Dónde veo los cierres de PRs?'), <>{tr('En')} <strong>{tr('Evolución → Eventos de PRs')}</strong>{tr('. Elige un día para separar los PRs integrados de los cerrados sin merge. Con token, pulsa')} <strong>{tr('Investigar')}</strong> {tr('para ver quién los cerró.')}</>],
      [tr('¿Qué gráfica elijo?'), <><strong>{tr('Salud')}</strong> {tr('muestra la nota y sus pilares.')} <strong>{tr('Métricas brutas')}</strong> {tr('muestra la cola abierta.')} <strong>{tr('Flujo por tramo')}</strong> {tr('compara entradas y cierres de PRs e issues.')}</>],
      [tr('¿Por qué hay una línea plana?'), <>{tr('Un pilar puede mantenerse en 100. Por ejemplo, la frescura está al máximo mientras ningún PR o issue abierto lleve 60 días sin actividad. La zona ámbar indica que faltan datos.')}</>],
      [tr('¿Cómo pruebo una mejora?'), <>{tr('Si aparece')} <strong>{tr('Simular mejora')}</strong> {tr('en el resumen, púlsalo para probar la propuesta. En el simulador,')} <strong>{tr('Restablecer valores reales')}</strong> {tr('deshace los ajustes.')}</>],
      [tr('¿Qué muestra el pulso ECG y la Tarjeta PNG?'), <>{tr('El monitor ECG del resumen traduce en tiempo real la salud, absorción y frescura del repo a ritmo cardíaco. Pulsa')} <strong>{tr('Tarjeta PNG')}</strong> {tr('para previsualizar en 3D y descargar o copiar una ficha resumen lista para compartir. Además, pulsa')} <code>Ctrl+K</code> {tr('(o')} <code>⌘K</code>{tr(') en cualquier vista para saltar entre modos, acciones y archivos.')}</>],
    ],
    demo: tr('Probar modo demo'),
  },
  profile: {
    summary: tr('Mira qué repos reciben más atención y quién contribuye.'),
    steps: [
      <>{tr('Escribe un usuario u organización y pulsa')} <strong>{tr('Cargar repos')}</strong>.</>,
      <>{tr('Marca al menos dos proyectos y pulsa')} <strong>{tr('Analizar seleccionados')}</strong> {tr('para ver el Radar.')}</>,
      <>{tr('Pulsa')} <strong>{tr('Aislar')}</strong> {tr('para centrarte en un repo o abre su radiografía con')} <strong>↗</strong>.</>,
    ],
    details: [
      [tr('¿Cómo leo el Radar?'), <>{tr('Humanos')} · {tr('Bots')} · {tr('Todos')}. {tr('Los cierres se asignan a quien cierra o fusiona y los commits a su autor. La demanda y la salud son globales.')} {tr('La atención se estima con los cierres de los últimos 30 días. En la matriz, más a la derecha significa más cierres y más arriba, mejor salud. Una burbuja grande indica más PRs e issues abiertos.')}</>],
      [tr('¿Quién trabaja en varios repos?'), <>{tr('En')} <strong>{tr('Desarrolladores compartidos')}</strong>{tr(', elige un periodo y activa')} <strong>{tr('Solo compartidos')}</strong>{tr('. Verás quién contribuyó a dos o más repos visibles.')}</>],
      [tr('¿Cómo cambia el reparto?'), <>{tr('Abre')} <strong>{tr('Flujo en el tiempo')}</strong> {tr('para ver seis semanas. Al ocultar un repo se recalcula el reparto entre los que siguen visibles.')}</>],
    ],
    demo: tr('Probar perfil demo (storytold)'),
  },
  comparator: {
    summary: tr('Compara varios proyectos y guarda tus listas.'),
    steps: [
      <>{tr('Pulsa')} <strong>{tr('Añadir')}</strong> {tr('para usar un repo o')} <strong>{tr('Escanear')}</strong> {tr('para cargar varios de una cuenta.')}</>,
      <>{tr('Elige una métrica. Pulsa una barra para abrir la radiografía de ese proyecto.')}</>,
      <>{tr('Con')} <strong>{tr('Cara a cara')}</strong> {tr('puedes elegir dos repos.')} <strong>{tr('Ver todos')}</strong> {tr('recupera el conjunto.')}</>,
    ],
    details: [
      [tr('¿Qué proyecto ha mejorado?'), <>{tr('Ordena la tabla por')} <strong>{tr('Evolución')}</strong>{tr('. Un guion indica que falta una medición comparable. Abre')} <strong>{tr('Columnas adicionales')}</strong> {tr('para ver más métricas.')}</>],
      [tr('¿Cómo guardo la selección?'), <>{tr('Pulsa')} <strong>{tr('Guardar lista actual')}</strong> {tr('y dale un nombre. La lista se guarda en este navegador.')}</>],
      [tr('¿Qué es la presión ponderada?'), <>{tr('Cada PR abierto cuenta el doble que un issue. La cifra se expresa por cada 1.000 estrellas, con una base mínima de 100.')}</>],
    ],
    demo: tr('Cargar org demo (storytold)'),
  },
  bot: {
    summary: tr('Sigue la actividad del bot y la cola del equipo.'),
    steps: [
      <>{tr('Escribe el nombre del bot, la app o el usuario. Puedes limitar la búsqueda a un repo o una organización.')}</>,
      <>{tr('Elige las fechas y pulsa')} <strong>{tr('Monitorizar')}</strong>{tr('. En una organización puedes seleccionar hasta 12 repos.')}</>,
      <>{tr('Abre')} <strong>{tr('Registro de trabajo')}</strong> {tr('para ver sus acciones y los enlaces a GitHub.')}</>,
    ],
    details: [
      [tr('Cómo se atribuyen las contribuciones'), <>{tr('Cada PR fusionado cuenta para su autor. Cada issue resuelta se asigna al autor del PR que la cerró o, sin PR, a quien la cerró. Los lotes configurados no reciben crédito.')}</>],
      [tr('¿Está bajando la cola del equipo?'), <>{tr('Con token, abre')} <strong>{tr('Saneamiento del Backlog')} → {tr('Global')} → {tr('Backlog acumulado')}</strong>{tr('. Elige')} <strong>{tr('PRs reales')}</strong> {tr('o')} <strong>Issues</strong>{tr('. Incluye el trabajo de todo el equipo y excluye los lotes que hayas configurado.')}</>],
      [tr('¿En qué repos trabaja el bot?'), <>{tr('El')} <strong>{tr('Mapa animado de ruta')}</strong> {tr('muestra sus saltos entre repos con estelas de cometas por tipo de acción (merge, PR, issue o triage) y contadores flotantes')} <code>+1</code>{tr('. En')} <strong>{tr('Actividad en el tiempo')}</strong> {tr('puedes agrupar las acciones por tipo o proyecto.')}</>],
      [tr('¿Qué provocó una caída de PRs?'), <>{tr('Para investigar un día concreto de un repo, ve a')} <strong>{tr('Radiografía → Evolución → Eventos de PRs')}</strong>{tr('. Allí puedes distinguir merges, cierres y lotes.')}</>],
    ],
    demo: tr('Probar Demo AutoCraft'),
  },
  atlas: {
    summary: tr('Explora el tamaño, la actividad y la evolución de tus repos en 2D y 3D.'),
    steps: [
      <>{tr('Añade repos individuales con')} <code>{tr('usuario/repo')}</code>{tr(', abre el selector de')} <strong>{tr('Usuario / Org')}</strong> {tr('para marcar varios a la vez o importa una lista.')}</>,
      <>{tr('Pulsa cualquier')} <strong>{tr('bola')}</strong> {tr('(repositorio o carpeta) para desplegar sus subcarpetas y archivos. El tamaño es proporcional entre todos los repos cargados.')}</>,
      <>{tr('Elige')} <strong>{tr('Calor · 30 d')}</strong> {tr('para ver dónde se trabaja o')} <strong>{tr('Evolución')}</strong> {tr('para reproducir los cambios. Vuelve a')} <strong>{tr('Tamaño')}</strong> {tr('para comparar líneas.')}</>,
    ],
    details: [
      [tr('¿Dónde se concentra la actividad?'), <>{tr('En')} <strong>{tr('Calor')}</strong>{tr(', cada commit cuenta una vez por ruta. Azul indica cero, naranja de uno a cinco y rojo seis o más. El gris indica que faltan datos. Pulsa un archivo del')} <strong>Inspector</strong> {tr('para localizarlo. La lista ordena por bytes × commits.')}</>],
      [tr('¿Cómo funciona la reproducción?'), <>{tr('En')} <strong>{tr('Evolución')}</strong>{tr(', pulsa ▶ o arrastra por las barras. Su altura indica el tamaño total. Cada repo aparece desde su primer commit y muestra su última versión muestreada hasta esa fecha. Los anillos reflejan los lenguajes por bytes.')}</>],
      [tr('¿Cuánta cuota usa el historial?'), <>{tr('Las dos vistas consultan GitHub solo al abrirlas y reutilizan datos durante 15 minutos. Calor empieza con hasta 30 commits por repo. Si hay más, puedes ampliar la muestra. Evolución toma hasta 10 versiones por repo. Con poca cuota se reducen las consultas.')}</>],
      [tr('¿Qué significan las formas y los colores?'), <>{tr('Las')} <strong>{tr('bolas')}</strong> {tr('son repositorios y carpetas coloreados por nivel de profundidad (Nivel 0 índigo, Nivel 1 cian, Nivel 2 esmeralda, Nivel 3 ámbar…). Su anillo exterior muestra el reparto de lenguajes. Los')} <strong>{tr('cuadrados')}</strong> {tr('(en 2D) o')} <strong>{tr('cubos')}</strong> {tr('(en 3D) son archivos coloreados según su lenguaje de programación.')}</>],
      [tr('¿Cómo cuenta las líneas de código exactas?'), <>{tr('Descarga el árbol recursivo del repo y lee los archivos de texto (hasta 1 MB, excluyendo binarios y enlaces simbólicos) contando líneas totales y sin vacías, exactamente como un análisis real archivo a archivo. Mientras cuenta, indica el progreso real y nunca inventa cifras.')}</>],
      [tr('¿Cómo ahorra cuota el recuento de líneas?'), <>{tr('En repos públicos lee el texto exacto fijado al commit vía')} <code>raw.githubusercontent.com</code> {tr('sin consumir cuota de tu token API. En repos privados usa lotes GraphQL serializados (~40 archivos por consulta). Además cada archivo se guarda por su hash')} <code>SHA</code> {tr('inmutable en este navegador, y puedes limpiarlo con')} <strong>{tr('Caché')}</strong>.</>],
      [tr('¿Cómo ordeno por tamaño y leo el código de un archivo?'), <>{tr('Pulsa')} <strong>{tr('Ordenar por tamaño')}</strong> {tr('(en 2D o 3D) para alinear carpetas (bolas) y archivos (cuadrados/cubos) en dos cuadrículas de mayor a menor. Si además filtras por un')} <strong>{tr('lenguaje')}</strong> {tr('en la leyenda, la cuadrícula se recompacta mostrando únicamente los archivos de ese lenguaje (al quitar el filtro o volver a pulsarlo vuelve a la cuadrícula original). Al pasar el ratón sobre cualquier archivo verás una')} <strong>{tr('vista previa rápida del código')}</strong>{tr(', y al hacer')} <strong>{tr('doble clic izquierdo')}</strong> {tr('se abre el visor completo dentro de la propia página.')}</>],
      [tr('¿Qué hacen Tour, Rayos X, Ctrl+K y Tarjeta PNG?'), <><strong>Tour</strong> {tr('vuela automáticamente por los módulos principales (o los archivos más activos en Calor).')} <strong>{tr('Rayos X')}</strong> {tr('aísla visualmente un lenguaje atenuando el resto. Con')} <code>Ctrl+K</code> {tr('puedes buscar cualquier archivo cargado y volar directo a él, y')} <strong>{tr('Tarjeta PNG')}</strong> {tr('exporta el resumen visual en alta resolución.')}</>],
    ],
    demo: tr('Probar demo (5 repos storytold)'),
  },
});

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="rp-guide-steps">
      {items.map((step, index) => <li key={index}>{step}</li>)}
    </ol>
  );
}

function More({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="rp-guide-more" onToggle={event => {
      const item = event.currentTarget;
      if (item.open) item.scrollIntoView({ block: 'nearest' });
    }}>
      <summary>{title}<ChevronDown size={16} aria-hidden /></summary>
      <div>{children}</div>
    </details>
  );
}

function ModeArticle({ topic }: { topic: AppMode }) {
  const guide = getGuides()[topic];
  return (
    <>
      <Steps items={guide.steps} />
      <p className="rp-guide-example">
        <CirclePlay size={17} aria-hidden />
        <span>{tr('Para practicar sin conexión, pulsa')} <strong>{guide.demo}</strong>{tr('. Los datos son simulados.')}</span>
      </p>
      <h4 className="rp-guide-label">{tr('Más detalles')}</h4>
      {guide.details.map(([title, answer]) => <More key={title} title={title}>{answer}</More>)}
    </>
  );
}

function EventsArticle() {
  return (
    <>
      <p className="rp-guide-path">{tr('Radiografía → Evolución → Eventos de PRs')}</p>
      <Steps items={[
        <>{tr('Analiza un repo y elige un día en la gráfica. La línea azul estima cuántos PRs quedaron abiertos.')}</>,
        <>{tr('Compara las entradas con los cierres. Cada PR integrado cuenta como un cierre.')}</>,
        <>{tr('Activa')} <strong>{tr('Excluir lotes de integración')}</strong> {tr('y comprueba si cambia el balance.')}</>,
      ]} />
      <div className="rp-guide-balance">
        <h4>{tr('Ejemplo de un día')}</h4>
        <div><span>{tr('PRs nuevos')}</span><strong className="text-violet-300">+8</strong></div>
        <div><span>{tr('Con merge')}</span><strong className="text-emerald-300">−10</strong></div>
        <div><span>{tr('Sin merge')}</span><strong className="text-amber-300">−4</strong></div>
        <div><strong>{tr('Cambio en la cola')}</strong><strong>−6 PRs</strong></div>
      </div>
      <More title={tr('¿Qué marcan los puntos blancos?')}>
        {tr('Señalan días con cambios fuertes en entradas o cierres. Los días se calculan en UTC. Hoy todavía puede faltar actividad.')}
      </More>
      <More title={tr('¿Quién cerró los PRs?')}>
        {tr('Con token, pulsa')} <strong>{tr('Investigar')}</strong> {tr('para ver hasta 1.000 cierres del día. El autor y quien cierra pueden ser distintos. Si coinciden muchos cierres con un lote, comprueba los PRs citados en su descripción.')}
      </More>
    </>
  );
}

const getPillars = () => [
  ['absorcion', tr('Absorción'), tr('Cierres frente a entradas en 30 días.')],
  ['prs', tr('Carga de PRs'), tr('PRs abiertos por cada 1.000 estrellas.')],
  ['issues', tr('Carga de issues'), tr('Issues abiertos por cada 1.000 estrellas.')],
  ['equilibrio', tr('Equilibrio'), tr('Proporción entre PRs e issues abiertos.')],
  ['frescura', tr('Frescura'), tr('Parte de la cola con actividad en 60 días.')],
] as const;

function ScoreArticle() {
  return (
    <>
      <p>{tr('La nota combina cinco pilares. En')} <strong>{tr('Radiografía → Pilares → Ver fórmulas')}</strong> {tr('puedes consultar el cálculo.')}</p>
      <div className="rp-guide-scale">
        <span className="text-rose-300"><b>0–39</b>{tr('Saturado')}</span>
        <span className="text-amber-300"><b>40–69</b>{tr('Congestionado')}</span>
        <span className="text-emerald-300"><b>70–100</b>{tr('Saludable')}</span>
      </div>
      <dl className="rp-guide-pillars">
        {getPillars().map(([key, title, description]) => (
          <div key={key}>
            <dt><strong>{title}</strong><span>{Math.round(PILLAR_WEIGHTS[key] * 100)} %</span></dt>
            <dd>{description}</dd>
          </div>
        ))}
      </dl>
      <More title={tr('¿Por qué hay una alerta con buena nota?')}>
        <p>{tr('El diagnóstico da prioridad a dos señales.')}</p>
        <p><strong>{tr('Revisión atascada.')}</strong> {tr('Hay más de 50 PRs y más de 1,2 PRs por issue.')}</p>
        <p><strong>{tr('Deuda acumulada.')}</strong> {tr('Más del 60 % de la cola lleva 60 días sin actividad y la absorción es inferior al 40 %.')}</p>
      </More>
      <More title={tr('¿Qué significa un 100 % de absorción?')}>
        {tr('Si hubo entradas, el equipo cerró tantos PRs e issues como recibió. Por encima del 100 % reduce la cola. Si tampoco hay nada abierto ni actividad en 30 días, verás')} <strong>{tr('Estable / Sin actividad reciente')}</strong>.
      </More>
      <More title={tr('¿Qué es el Bus Factor?')}>
        {tr('Indica cuánto trabajo concentran pocos autores. Con al menos cinco commits en la muestra, hay un aviso si los dos primeros autores superan el 70 %.')}
      </More>
    </>
  );
}

function HistoryArticle({ onClearHistory }: Pick<GuideSidebarProps, 'onClearHistory'>) {
  const [status, setStatus] = useState('');
  function clear() {
    if (window.confirm(tr('¿Borrar todas las mediciones de cambios de este navegador?'))) {
      setStatus(onClearHistory() ? tr('Historial borrado.') : tr('No se pudo borrar el historial.'));
    }
  }

  return (
    <>
      <p><strong>{tr('¿Qué ha cambiado?')}</strong> {tr('compara las dos últimas mediciones completas guardadas en este navegador.')}</p>
      <Steps items={[
        <>{tr('Analiza un repo para tener una referencia.')}</>,
        <>{tr('Pulsa')} <strong>{tr('Actualizar')}</strong> {tr('en el informe o repite el análisis tras 15 minutos.')}</>,
        <>{tr('Abre')} <strong>{tr('¿Qué ha cambiado?')}</strong> {tr('para ver qué pilares movieron la nota.')}</>,
      ]} />
      <More title={tr('¿Por qué no veo diferencias?')}>
        {tr('Los datos de caché, las simulaciones y los informes parciales no crean mediciones. Las demos usan ejemplos ficticios.')}
      </More>
      <More title={tr('¿Cómo comparo la actividad de un bot?')}>
        {tr('Repite la consulta con el mismo bot, alcance, repos y rango. Las fechas personalizadas deben coincidir. Muestra todos los repos y comprueba que la fuente y la cobertura sean las mismas.')}
      </More>
      <div className="mt-6 space-y-2">
        <p>{tr('Al borrar las mediciones conservas tus listas, el token y la caché.')}</p>
        <button type="button" className="rp-control !text-rose-300" onClick={clear}>
          <Trash2 size={15} /> {tr('Borrar historial de cambios')}
        </button>
        <p role="status">{status}</p>
      </div>
    </>
  );
}

function TokenArticle({ hasToken, onOpenTokenModal }: Pick<GuideSidebarProps, 'hasToken' | 'onOpenTokenModal'>) {
  return (
    <>
      <p>{tr('Pulsa el indicador')} <strong>API</strong> {tr('de la cabecera para consultar la cuota disponible.')}</p>
      <p className="mt-3"><strong>{tr('Sin token')}</strong> {tr('puedes analizar repos públicos. Las gráficas usan una muestra reciente y avisan si falta cobertura.')}</p>
      <p className="mt-3"><strong>{tr('Con token')}</strong> {tr('tienes más consultas, fechas anteriores en Eventos de PRs y acceso al saneamiento del Monitor Bot.')}</p>
      <button type="button" className="rp-control my-5 w-full" onClick={onOpenTokenModal}>
        <KeyRound size={15} />{hasToken ? tr('Gestionar GitHub Token') : tr('Configurar GitHub Token')}
      </button>
      <More title={tr('¿Dónde se guarda mi token?')}>
        {tr('En este navegador. Se envía a GitHub al hacer consultas. Puedes retirarlo desde')} <strong>{tr('Token activo → Eliminar token')}</strong>.
      </More>
      <More title={tr('¿Qué hago si agoto la cuota?')}>
        {tr('Espera a que se renueve o usa una demo sin conexión. RepoPulse reutiliza las respuestas durante 15 minutos para ahorrar consultas.')}
      </More>
    </>
  );
}

export function GuideSidebar({ mode, onNavigate, onClearHistory, hasToken, onClose, onOpenTokenModal }: GuideSidebarProps) {
  const [topic, setTopic] = useState<Topic | null>(null);
  const [mobile, setMobile] = useState(() => !window.matchMedia('(min-width: 1024px)').matches);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const previous = useRef<{ id: Topic; top: number } | null>(null);
  const sections = getSections();
  const help = getHelp();
  const guides = getGuides();
  const section = sections.find(([key]) => key === topic);
  const article = section ?? help.find(([key]) => key === topic);
  const Icon = article?.[2];
  const destination = section ?? (topic === 'events' || topic === 'score' ? sections[0] : null);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const resize = () => setMobile(!desktop.matches);
    desktop.addEventListener('change', resize);
    return () => desktop.removeEventListener('change', resize);
  }, []);

  useLayoutEffect(() => {
    const source = document.activeElement;
    const modal = dialog.current;
    const overflow = document.body.style.overflow;
    if (modal) {
      modal.showModal();
      document.body.style.overflow = 'hidden';
    }
    closeButton.current?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[aria-modal=true]')) onClose();
    };
    if (!mobile) document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', escape);
      if (modal) {
        modal.close();
        document.body.style.overflow = overflow;
      }
      if (source instanceof HTMLElement) source.focus({ preventScroll: true });
    };
  }, [mobile, onClose]);

  useLayoutEffect(() => {
    const panel = scroll.current;
    if (!panel) return;
    if (topic) {
      panel.scrollTop = 0;
      backButton.current?.focus({ preventScroll: true });
    } else if (previous.current) {
      panel.scrollTop = previous.current.top;
      panel.querySelector<HTMLButtonElement>(`[data-topic="${previous.current.id}"]`)?.focus({ preventScroll: true });
    }
  }, [topic]);

  function open(id: Topic) {
    previous.current = { id, top: scroll.current?.scrollTop ?? 0 };
    setTopic(id);
  }

  const content = (
    <>
      <div className="rp-guide-header">
        {topic ? (
          <button type="button" ref={backButton} onClick={() => setTopic(null)} aria-label={tr('Volver a la guía rápida')}>
            <ArrowLeft size={17} /> {tr('Guía rápida')}
          </button>
        ) : (
          <h2><BookOpen size={19} /> {tr('Guía rápida')}</h2>
        )}
        <button type="button" onClick={onClose} ref={closeButton} aria-label={tr('Cerrar guía')}>
          <X size={18} />
        </button>
      </div>
      <div className="rp-guide-scroll" ref={scroll}>
        {article && Icon ? (
          <div className="rp-guide-article" data-topic={topic}>
            <h3><span className="rp-guide-icon"><Icon size={20} /></span>{article[1]}</h3>
            {section && <ModeArticle topic={section[0]} />}
            {topic === 'events' && <EventsArticle />}
            {topic === 'score' && <ScoreArticle />}
            {topic === 'history' && <HistoryArticle onClearHistory={onClearHistory} />}
            {topic === 'token' && <TokenArticle hasToken={hasToken} onOpenTokenModal={onOpenTokenModal} />}
            {destination && (mode !== destination[0] || mobile) && (
              <button type="button" className="rp-guide-go" onClick={() => {
                if (mode !== destination[0]) onNavigate(destination[0]);
                if (mobile) onClose();
                else backButton.current?.focus();
              }}>
                {mode === destination[0] ? tr('Volver a') : tr('Ir a')} {destination[1]} <ArrowRight size={16} />
              </button>
            )}
          </div>
        ) : (
          <>
            <h3 className="rp-guide-label">{tr('Paso a paso')}</h3>
            <div className="space-y-2">
              {sections.map(([key, title, Symbol]) => (
                <button type="button" key={key} className="rp-guide-card" data-topic={key}
                  onClick={() => open(key)} aria-label={tr('Ver pasos de {0}', title)}
                  aria-describedby={`guide-${key}`} aria-current={mode === key ? 'location' : undefined}>
                  <span className="rp-guide-icon"><Symbol size={19} /></span>
                  <span>
                    <strong>{title}{mode === key && <small>{tr('En uso')}</small>}</strong>
                    <span id={`guide-${key}`}>{guides[key].summary}</span>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
            <h3 className="rp-guide-label mt-6">{tr('Consultas rápidas')}</h3>
            {help.map(([key, title, Symbol]) => (
              <button key={key} type="button" className="rp-guide-link" data-topic={key} onClick={() => open(key)}>
                <Symbol size={16} />{title}<ChevronRight size={15} />
              </button>
            ))}
          </>
        )}
      </div>
      <div className="rp-guide-footer">
        <a className="rp-guide-go" href={`./guide.html${topic ? '#' + topic : ''}`}
          target="_blank" rel="noopener noreferrer">
          <BookOpenText size={17} aria-hidden /> {tr('Guía completa')}
          <ExternalLink size={14} aria-hidden />
          <span className="sr-only">{tr('Se abre en otra pestaña')}</span>
        </a>
      </div>
    </>
  );

  // The wide guide stays docked. A native dialog keeps keyboard focus inside the mobile drawer.
  return mobile ? (
    <dialog ref={dialog} id="quick-guide" className="rp-guide" aria-label={tr('Guía rápida de RepoPulse')} aria-modal="true"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      {content}
    </dialog>
  ) : (
    <aside id="quick-guide" className="rp-guide" aria-label={tr('Guía rápida de RepoPulse')}>{content}</aside>
  );
}
