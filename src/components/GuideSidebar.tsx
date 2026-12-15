import {
  ArrowLeft, ArrowRight, BookOpen, ChevronDown, ChevronRight, CirclePlay,
  Gauge, GitPullRequest, History, KeyRound, Trash2, X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { sections } from '../data/sections';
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

const help = [
  ['events', '¿Por qué bajaron los PRs?', GitPullRequest],
  ['score', '¿Cómo se calcula la nota?', Gauge],
  ['history', 'Historial de cambios', History],
  ['token', 'Token y cuota de GitHub', KeyRound],
] as const;

type Topic = AppMode | typeof help[number][0];
type ModeGuide = {
  summary: string;
  steps: ReactNode[];
  details: [string, ReactNode][];
  demo: string;
};

const guides: Record<AppMode, ModeGuide> = {
  radiography: {
    summary: 'Revisa la salud de un repo e investiga caídas de PRs.',
    steps: [
      <>Pega la URL del repo o escribe <code>usuario/repo</code> y pulsa <strong>Analizar</strong>.</>,
      <>En <strong>Resumen</strong>, busca el freno principal. En <strong>Pilares</strong>, mira cuánto pesa en la nota.</>,
      <>Abre el <strong>Simulador</strong> para probar cambios sin alterar el informe real.</>,
    ],
    details: [
      ['¿Dónde veo los cierres de PRs?', <>En <strong>Evolución → Eventos de PRs</strong>. Elige un día para separar los PRs integrados de los cerrados sin merge. Con token, pulsa <strong>Investigar</strong> para ver quién los cerró.</>],
      ['¿Qué gráfica elijo?', <><strong>Salud</strong> muestra la nota y sus pilares. <strong>Métricas brutas</strong> muestra la cola abierta. <strong>Flujo por tramo</strong> compara entradas y cierres de PRs e issues.</>],
      ['¿Por qué hay una línea plana?', <>Un pilar puede mantenerse en 100. Por ejemplo, la frescura está al máximo mientras ningún PR o issue abierto lleve 60 días sin actividad. La zona ámbar indica que faltan datos.</>],
      ['¿Cómo pruebo una mejora?', <>Si aparece <strong>Simular mejora</strong> en el resumen, púlsalo para probar la propuesta. En el simulador, <strong>Restablecer valores reales</strong> deshace los ajustes.</>],
      ['¿Qué muestra el pulso ECG y la Tarjeta PNG?', <>El monitor ECG del resumen traduce en tiempo real la salud, absorción y frescura del repo a ritmo cardíaco. Pulsa <strong>Tarjeta PNG</strong> para previsualizar en 3D y descargar o copiar una ficha resumen lista para compartir. Además, pulsa <code>Ctrl+K</code> (o <code>⌘K</code>) en cualquier vista para saltar entre modos, acciones y archivos.</>],
    ],
    demo: 'Probar modo demo',
  },
  profile: {
    summary: 'Mira qué repos reciben más atención y quién contribuye.',
    steps: [
      <>Escribe un usuario u organización y pulsa <strong>Cargar repos</strong>.</>,
      <>Marca al menos dos proyectos y pulsa <strong>Analizar seleccionados</strong> para ver el Radar.</>,
      <>Pulsa <strong>Aislar</strong> para centrarte en un repo o abre su radiografía con <strong>↗</strong>.</>,
    ],
    details: [
      ['¿Cómo leo el Radar?', <>La atención se estima con los cierres de los últimos 30 días. En la matriz, más a la derecha significa más cierres y más arriba, mejor salud. Una burbuja grande indica más PRs e issues abiertos.</>],
      ['¿Quién trabaja en varios repos?', <>En <strong>Desarrolladores compartidos</strong>, elige un periodo y activa <strong>Solo compartidos</strong>. Verás quién contribuyó a dos o más repos visibles.</>],
      ['¿Cómo cambia el reparto?', <>Abre <strong>Flujo en el tiempo</strong> para ver seis semanas. Al ocultar un repo se recalcula el reparto entre los que siguen visibles.</>],
    ],
    demo: 'Probar perfil demo (storytold)',
  },
  comparator: {
    summary: 'Compara varios proyectos y guarda tus listas.',
    steps: [
      <>Pulsa <strong>Añadir</strong> para usar un repo o <strong>Escanear</strong> para cargar varios de una cuenta.</>,
      <>Elige una métrica. Pulsa una barra para abrir la radiografía de ese proyecto.</>,
      <>Con <strong>Cara a cara</strong> puedes elegir dos repos. <strong>Ver todos</strong> recupera el conjunto.</>,
    ],
    details: [
      ['¿Qué proyecto ha mejorado?', <>Ordena la tabla por <strong>Evolución</strong>. Un guion indica que falta una medición comparable. Abre <strong>Columnas adicionales</strong> para ver más métricas.</>],
      ['¿Cómo guardo la selección?', <>Pulsa <strong>Guardar lista actual</strong> y dale un nombre. La lista se guarda en este navegador.</>],
      ['¿Qué es la presión ponderada?', <>Cada PR abierto cuenta el doble que un issue. La cifra se expresa por cada 1.000 estrellas, con una base mínima de 100.</>],
    ],
    demo: 'Cargar org demo (storytold)',
  },
  bot: {
    summary: 'Sigue la actividad del bot y la cola del equipo.',
    steps: [
      <>Escribe el nombre del bot, la app o el usuario. Puedes limitar la búsqueda a un repo o una organización.</>,
      <>Elige las fechas y pulsa <strong>Monitorizar</strong>. En una organización puedes seleccionar hasta 12 repos.</>,
      <>Abre <strong>Registro de trabajo</strong> para ver sus acciones y los enlaces a GitHub.</>,
    ],
    details: [
      ['¿Está bajando la cola del equipo?', <>Con token, abre <strong>Saneamiento del Backlog → Backlog acumulado</strong>. Elige <strong>PRs reales</strong> o <strong>Issues</strong>. Incluye el trabajo de todo el equipo y excluye los lotes que hayas configurado.</>],
      ['¿En qué repos trabaja el bot?', <>El <strong>Mapa animado de ruta</strong> muestra sus saltos entre repos con estelas de cometas por tipo de acción (merge, PR, issue o triage) y contadores flotantes <code>+1</code>. En <strong>Actividad en el tiempo</strong> puedes agrupar las acciones por tipo o proyecto.</>],
      ['¿Qué provocó una caída de PRs?', <>Para investigar un día concreto de un repo, ve a <strong>Radiografía → Evolución → Eventos de PRs</strong>. Allí puedes distinguir merges, cierres y lotes.</>],
    ],
    demo: 'Probar Demo AutoCraft',
  },
  atlas: {
    summary: 'Explora el tamaño, la actividad y la evolución de tus repos en 2D y 3D.',
    steps: [
      <>Añade repos individuales con <code>usuario/repo</code>, abre el selector de <strong>Usuario / Org</strong> para marcar varios a la vez o importa una lista.</>,
      <>Pulsa cualquier <strong>bola</strong> (repositorio o carpeta) para desplegar sus subcarpetas y archivos. El tamaño es proporcional entre todos los repos cargados.</>,
      <>Elige <strong>Calor · 30 d</strong> para ver dónde se trabaja o <strong>Evolución</strong> para reproducir los cambios. Vuelve a <strong>Tamaño</strong> para comparar líneas.</>,
    ],
    details: [
      ['¿Dónde se concentra la actividad?', <>En <strong>Calor</strong>, cada commit cuenta una vez por ruta. Azul indica cero, naranja de uno a cinco y rojo seis o más. El gris indica que faltan datos. Pulsa un archivo del <strong>Inspector</strong> para localizarlo. La lista ordena por bytes × commits.</>],
      ['¿Cómo funciona la reproducción?', <>En <strong>Evolución</strong>, pulsa ▶ o arrastra por las barras. Su altura indica el tamaño total. Cada repo aparece desde su primer commit y muestra su última versión muestreada hasta esa fecha. Los anillos reflejan los lenguajes por bytes.</>],
      ['¿Cuánta cuota usa el historial?', <>Las dos vistas consultan GitHub solo al abrirlas y reutilizan datos durante 15 minutos. Calor empieza con hasta 30 commits por repo. Si hay más, puedes ampliar la muestra. Evolución toma hasta 10 versiones por repo. Con poca cuota se reducen las consultas.</>],
      ['¿Qué significan las formas y los colores?', <>Las <strong>bolas</strong> son repositorios y carpetas coloreados por nivel de profundidad (Nivel 0 índigo, Nivel 1 cian, Nivel 2 esmeralda, Nivel 3 ámbar…). Su anillo exterior muestra el reparto de lenguajes. Los <strong>cuadrados</strong> (en 2D) o <strong>cubos</strong> (en 3D) son archivos coloreados según su lenguaje de programación.</>],
      ['¿Cómo cuenta las líneas de código exactas?', <>Descarga el árbol recursivo del repo y lee los archivos de texto (hasta 1 MB, excluyendo binarios y enlaces simbólicos) contando líneas totales y sin vacías, exactamente como un análisis real archivo a archivo. Mientras cuenta, indica el progreso real y nunca inventa cifras.</>],
      ['¿Cómo ahorra cuota el recuento de líneas?', <>En repos públicos lee el texto exacto fijado al commit vía <code>raw.githubusercontent.com</code> sin consumir cuota de tu token API. En repos privados usa lotes GraphQL serializados (~40 archivos por consulta). Además cada archivo se guarda por su hash <code>SHA</code> inmutable en este navegador, y puedes limpiarlo con <strong>Caché</strong>.</>],
      ['¿Cómo ordeno por tamaño y leo el código de un archivo?', <>Pulsa <strong>Ordenar por tamaño</strong> (en 2D o 3D) para alinear carpetas (bolas) y archivos (cuadrados/cubos) en dos cuadrículas de mayor a menor. Si además filtras por un <strong>lenguaje</strong> en la leyenda, la cuadrícula se recompacta mostrando únicamente los archivos de ese lenguaje (al quitar el filtro o volver a pulsarlo vuelve a la cuadrícula original). Al pasar el ratón sobre cualquier archivo verás una <strong>vista previa rápida del código</strong>, y al hacer <strong>doble clic izquierdo</strong> se abre el visor completo dentro de la propia página.</>],
      ['¿Qué hacen Tour, Rayos X, Ctrl+K y Tarjeta PNG?', <><strong>Tour</strong> vuela automáticamente por los módulos principales (o los archivos más activos en Calor). <strong>Rayos X</strong> aísla visualmente un lenguaje atenuando el resto. Con <code>Ctrl+K</code> puedes buscar cualquier archivo cargado y volar directo a él, y <strong>Tarjeta PNG</strong> exporta el resumen visual en alta resolución.</>],
    ],
    demo: 'Probar demo (5 repos storytold)',
  },
};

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
  const guide = guides[topic];
  return (
    <>
      <Steps items={guide.steps} />
      <p className="rp-guide-example">
        <CirclePlay size={17} aria-hidden />
        <span>Para practicar sin conexión, pulsa <strong>{guide.demo}</strong>. Los datos son simulados.</span>
      </p>
      <h4 className="rp-guide-label">Más detalles</h4>
      {guide.details.map(([title, answer]) => <More key={title} title={title}>{answer}</More>)}
    </>
  );
}

function EventsArticle() {
  return (
    <>
      <p className="rp-guide-path">Radiografía → Evolución → Eventos de PRs</p>
      <Steps items={[
        <>Analiza un repo y elige un día en la gráfica. La línea azul estima cuántos PRs quedaron abiertos.</>,
        <>Compara las entradas con los cierres. Cada PR integrado cuenta como un cierre.</>,
        <>Activa <strong>Excluir lotes de integración</strong> y comprueba si cambia el balance.</>,
      ]} />
      <div className="rp-guide-balance">
        <h4>Ejemplo de un día</h4>
        <div><span>PRs nuevos</span><strong className="text-violet-300">+8</strong></div>
        <div><span>Con merge</span><strong className="text-emerald-300">−10</strong></div>
        <div><span>Sin merge</span><strong className="text-amber-300">−4</strong></div>
        <div><strong>Cambio en la cola</strong><strong>−6 PRs</strong></div>
      </div>
      <More title="¿Qué marcan los puntos blancos?">
        Señalan días con cambios fuertes en entradas o cierres. Los días se calculan en UTC. Hoy todavía puede faltar actividad.
      </More>
      <More title="¿Quién cerró los PRs?">
        Con token, pulsa <strong>Investigar</strong> para ver hasta 1.000 cierres del día. El autor y quien cierra pueden ser distintos. Si coinciden muchos cierres con un lote, comprueba los PRs citados en su descripción.
      </More>
    </>
  );
}

const pillars = [
  ['absorcion', 'Absorción', 'Cierres frente a entradas en 30 días.'],
  ['prs', 'Carga de PRs', 'PRs abiertos por cada 1.000 estrellas.'],
  ['issues', 'Carga de issues', 'Issues abiertos por cada 1.000 estrellas.'],
  ['equilibrio', 'Equilibrio', 'Proporción entre PRs e issues abiertos.'],
  ['frescura', 'Frescura', 'Parte de la cola con actividad en 60 días.'],
] as const;

function ScoreArticle() {
  return (
    <>
      <p>La nota combina cinco pilares. En <strong>Radiografía → Pilares → Ver fórmulas</strong> puedes consultar el cálculo.</p>
      <div className="rp-guide-scale">
        <span className="text-rose-300"><b>0–39</b>Saturado</span>
        <span className="text-amber-300"><b>40–69</b>Congestionado</span>
        <span className="text-emerald-300"><b>70–100</b>Saludable</span>
      </div>
      <dl className="rp-guide-pillars">
        {pillars.map(([key, title, description]) => (
          <div key={key}>
            <dt><strong>{title}</strong><span>{Math.round(PILLAR_WEIGHTS[key] * 100)} %</span></dt>
            <dd>{description}</dd>
          </div>
        ))}
      </dl>
      <More title="¿Por qué hay una alerta con buena nota?">
        <p>El diagnóstico da prioridad a dos señales.</p>
        <p><strong>Revisión atascada.</strong> Hay más de 50 PRs y más de 1,2 PRs por issue.</p>
        <p><strong>Deuda acumulada.</strong> Más del 60 % de la cola lleva 60 días sin actividad y la absorción es inferior al 40 %.</p>
      </More>
      <More title="¿Qué significa un 100 % de absorción?">
        Si hubo entradas, el equipo cerró tantos PRs e issues como recibió. Por encima del 100 % reduce la cola. Si tampoco hay nada abierto ni actividad en 30 días, verás <strong>Estable / Sin actividad reciente</strong>.
      </More>
      <More title="¿Qué es el Bus Factor?">
        Indica cuánto trabajo concentran pocos autores. Con al menos cinco commits en la muestra, hay un aviso si los dos primeros autores superan el 70 %.
      </More>
    </>
  );
}

function HistoryArticle({ onClearHistory }: Pick<GuideSidebarProps, 'onClearHistory'>) {
  const [status, setStatus] = useState('');
  function clear() {
    if (window.confirm('¿Borrar todas las mediciones de cambios de este navegador?')) {
      setStatus(onClearHistory() ? 'Historial borrado.' : 'No se pudo borrar el historial.');
    }
  }

  return (
    <>
      <p><strong>¿Qué ha cambiado?</strong> compara las dos últimas mediciones completas guardadas en este navegador.</p>
      <Steps items={[
        <>Analiza un repo para tener una referencia.</>,
        <>Pulsa <strong>Actualizar</strong> en el informe o repite el análisis tras 15 minutos.</>,
        <>Abre <strong>¿Qué ha cambiado?</strong> para ver qué pilares movieron la nota.</>,
      ]} />
      <More title="¿Por qué no veo diferencias?">
        Los datos de caché, las simulaciones y los informes parciales no crean mediciones. Las demos usan ejemplos ficticios.
      </More>
      <More title="¿Cómo comparo la actividad de un bot?">
        Repite la consulta con el mismo bot, alcance, repos y rango. Las fechas personalizadas deben coincidir. Muestra todos los repos y comprueba que la fuente y la cobertura sean las mismas.
      </More>
      <div className="mt-6 space-y-2">
        <p>Al borrar las mediciones conservas tus listas, el token y la caché.</p>
        <button type="button" className="rp-control !text-rose-300" onClick={clear}>
          <Trash2 size={15} /> Borrar historial de cambios
        </button>
        <p role="status">{status}</p>
      </div>
    </>
  );
}

function TokenArticle({ hasToken, onOpenTokenModal }: Pick<GuideSidebarProps, 'hasToken' | 'onOpenTokenModal'>) {
  return (
    <>
      <p>Pulsa el indicador <strong>API</strong> de la cabecera para consultar la cuota disponible.</p>
      <p className="mt-3"><strong>Sin token</strong> puedes analizar repos públicos. Las gráficas usan una muestra reciente y avisan si falta cobertura.</p>
      <p className="mt-3"><strong>Con token</strong> tienes más consultas, fechas anteriores en Eventos de PRs y acceso al saneamiento del Monitor Bot.</p>
      <button type="button" className="rp-control my-5 w-full" onClick={onOpenTokenModal}>
        <KeyRound size={15} />{hasToken ? 'Gestionar GitHub Token' : 'Configurar GitHub Token'}
      </button>
      <More title="¿Dónde se guarda mi token?">
        En este navegador. Se envía a GitHub al hacer consultas. Puedes retirarlo desde <strong>Token activo → Eliminar token</strong>.
      </More>
      <More title="¿Qué hago si agoto la cuota?">
        Espera a que se renueve o usa una demo sin conexión. RepoPulse reutiliza las respuestas durante 15 minutos para ahorrar consultas.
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
          <button type="button" ref={backButton} onClick={() => setTopic(null)} aria-label="Volver a la guía rápida">
            <ArrowLeft size={17} /> Guía rápida
          </button>
        ) : (
          <h2><BookOpen size={19} /> Guía rápida</h2>
        )}
        <button type="button" onClick={onClose} ref={closeButton} aria-label="Cerrar guía">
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
                {mode === destination[0] ? 'Volver a' : 'Ir a'} {destination[1]} <ArrowRight size={16} />
              </button>
            )}
          </div>
        ) : (
          <>
            <h3 className="rp-guide-label">Paso a paso</h3>
            <div className="space-y-2">
              {sections.map(([key, title, Symbol]) => (
                <button type="button" key={key} className="rp-guide-card" data-topic={key}
                  onClick={() => open(key)} aria-label={`Ver pasos de ${title}`}
                  aria-describedby={`guide-${key}`} aria-current={mode === key ? 'location' : undefined}>
                  <span className="rp-guide-icon"><Symbol size={19} /></span>
                  <span>
                    <strong>{title}{mode === key && <small>En uso</small>}</strong>
                    <span id={`guide-${key}`}>{guides[key].summary}</span>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
            <h3 className="rp-guide-label mt-6">Consultas rápidas</h3>
            {help.map(([key, title, Symbol]) => (
              <button key={key} type="button" className="rp-guide-link" data-topic={key} onClick={() => open(key)}>
                <Symbol size={16} />{title}<ChevronRight size={15} />
              </button>
            ))}
          </>
        )}
      </div>
    </>
  );

  // The wide guide stays docked. A native dialog keeps keyboard focus inside the mobile drawer.
  return mobile ? (
    <dialog ref={dialog} id="quick-guide" className="rp-guide" aria-label="Guía rápida de RepoPulse" aria-modal="true"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      {content}
    </dialog>
  ) : (
    <aside id="quick-guide" className="rp-guide" aria-label="Guía rápida de RepoPulse">{content}</aside>
  );
}
