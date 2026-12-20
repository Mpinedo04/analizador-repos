import { BookOpen, CircleHelp, GitPullRequest, History, KeyRound, type LucideIcon } from 'lucide-react';
import { getLanguage, tr } from '../i18n';
import { getSections } from './sections';

export interface GuideChapter {
  id: string;
  title: string;
  icon: LucideIcon;
  intro: string;
  demo?: string;
  image?: string;
  topics: { id: string; title: string; paragraphs: string[] }[];
}

// Keep long-form copy in the guide entry only. Pair each paragraph with its translation.
export function getGuide(): GuideChapter[] {
  const copy = (es: string, en: string) => getLanguage() === 'es' ? es : en;
  const topic = (id: string, title: string, ...paragraphs: string[]) => ({ id, title, paragraphs });
  const [health, profile, compare, bot, atlas] = getSections().map(([id, title, icon]) => ({ id, title, icon }));
  return [
    {
      id: 'start', title: tr('Primeros pasos'), icon: BookOpen,
      intro: copy(
        '¿Dónde se acumula el trabajo de revisión? Sigue un ejemplo desde la comparación de cinco proyectos hasta el informe de un solo repositorio.',
        'Where is review work piling up? Follow an example from a comparison of five projects down to a single repository report.'),
      demo: 'compare',
      image: new URL('../../docs/screenshots/compare.jpg', import.meta.url).href,
      topics: [
        topic('tour', copy('Tu primer análisis en tres pasos', 'Your first analysis in three steps'),
          copy('**1. Abre la demo.** En el Comparador, pulsa la barra de **craft-anything**. Su nota es 58 sobre 100. Las demos usan datos simulados y se abren en otra pestaña sin pedir cuenta ni token. Las cifras no describen el trabajo real de Storytold.',
            '**1. Open the demo.** In Compare, select the **craft-anything** bar. Its score is 58 out of 100. Demos open in a new tab with simulated data and need no account or token. The figures do not describe Storytold’s actual work.'),
          copy('**2. Busca el motivo.** En Resumen, compara los 112 elementos que se abrieron en 30 días con los 54 que se cerraron. Por cada 100 entradas se cerraron unas 48. La diferencia de 58 es el saldo del periodo. Que coincida con la nota es casualidad.',
            '**2. Find the cause.** In Summary, compare the 112 items opened over 30 days with the 54 closed. About 48 items closed for every 100 that came in. The difference of 58 is the net flow for the period. Its match with the score is a coincidence.'),
          copy('**3. Prueba una mejora.** Abre Simulador y sube la absorción al 100 %. Observa cuánto mejora la nota y si sigue el aviso de revisión. Después prueba a reducir los PRs a la mitad. ¿Qué cambio elimina el aviso?',
            '**3. Test an improvement.** Open Simulator and raise absorption to 100%. See how far the score rises and whether the review warning remains. Then try halving the open PRs. Which change clears the warning?')),
        topic('basics', copy('De la demo a un repositorio real', 'From the demo to a live repository'),
          copy('Un **repositorio** guarda el código y su historial. Un **issue** registra una tarea o problema. Un **pull request (PR)** propone cambios. Un **merge** integra esos cambios y cierra el PR. La **cola** reúne lo que sigue abierto.',
            'A **repository** holds code and its history. An **issue** tracks a task or problem. A **pull request (PR)** proposes changes. A **merge** integrates those changes and closes the PR. The **backlog** is the work that remains open.'),
          copy('Pulsa **Abrir RepoPulse**. En Radiografía, escribe Mpinedo04/analizador-repos o pega la URL del repositorio en GitHub. Pulsa **Analizar** y espera a que se complete la carga. Si ya hay un informe, abre el formulario superior para cambiar de proyecto.',
            'Select **Open RepoPulse**. In Repo health, enter Mpinedo04/analizador-repos or paste the GitHub repository URL. Select **Analyze** and wait for loading to finish. If a report is already open, expand the form at the top to switch projects.')),
        topic('navigation', copy('Navegación, idioma y atajos', 'Navigation, language and shortcuts'),
          copy('Cambia de herramienta en la cabecera. Al volver en la misma pestaña recuperarás la vista y su posición. **Ctrl+K** o **⌘K** abre la paleta. Escribe parte de un nombre, usa las flechas y pulsa Intro para abrir una acción, un repo o un archivo cargado. Esc cierra la paleta.',
            'Switch tools in the header. Returning in the same tab restores your view and scroll position. **Ctrl+K** or **⌘K** opens the command palette. Type part of a name, use the arrows and press Enter to open an action, repository or loaded file. Esc closes the palette.'),
          copy('El selector **EN / ES** guarda el idioma en este navegador. El contenido original de GitHub conserva su idioma. Usa **Guía** para consultar pasos rápidos o copia la dirección de un apartado de esta guía para compartirlo.',
            'The **EN / ES** selector saves your language in this browser. Original GitHub content keeps its language. Use **Guide** for quick instructions or copy a section link from this guide to share it.')),
      ],
    },
    {
      ...health, demo: 'health', image: new URL('../../docs/screenshots/health.jpg', import.meta.url).href,
      intro: copy('Lee el diagnóstico junto a los recuentos que lo explican. La nota orienta una revisión y no evalúa la calidad del código ni a las personas.',
        'Read the diagnosis alongside the counts behind it. The score helps prioritize a review. It does not assess code quality or individual performance.'),
      topics: [
        topic('summary', copy('Qué mirar en el resumen', 'What to check in the summary'),
          copy('Comprueba el nombre, la última publicación y el último envío de código. Usa el enlace al repositorio para contrastar el contexto. Una estrella indica interés. Un fork es una copia independiente. Ninguno mide la capacidad de revisión.',
            'Check the name, latest release and last push. Follow the repository link for context. A star indicates interest. A fork is an independent copy. Neither measures review capacity.'),
          copy('El pulso **ECG** representa salud, absorción y frescura a partir del informe cargado. La animación no indica que estén llegando eventos en directo. Lee el punto fuerte y el mayor freno. **Simular mejora** lleva la propuesta al simulador.',
            'The **ECG** visualizes health, absorption and freshness from the loaded report. The animation does not mean new events are streaming in. Check the biggest strength and bottleneck. **Simulate improvement** takes the suggested change to the simulator.')),
        topic('score', copy('Cómo se calcula la nota', 'How the health score works'),
          copy('En **Pilares** abre las fórmulas. Cada pilar puntúa de 0 a 100. La nota redondea la suma ponderada. Por ejemplo, un 80 en un pilar que pesa el 25 % aporta 20 puntos.',
            'Open the formulas in **Pillars**. Each pillar scores from 0 to 100. The final score rounds the weighted sum. For example, 80 in a pillar worth 25% contributes 20 points.'),
          copy('**Absorción · 35 %**. Divide cierres entre entradas de PRs e issues en 30 días. El denominador mínimo es uno. Si se cierra más de lo que entra, la tasa supera el 100 %, pero el pilar aporta como máximo 35 puntos.',
            '**Absorption · 35%.** Divide closed PRs and issues by incoming ones over 30 days. The minimum denominator is one. Closing more than arrives takes the rate above 100%, but the pillar contributes at most 35 points.'),
          copy('**Carga de PRs · 25 %** y **carga de issues · 15 %**. Cuenta cada cola por separado por cada 1.000 estrellas, con una base mínima de 100 estrellas. Una densidad mayor resta puntos. Los proyectos pequeños y grandes pueden tener la misma cola y distinta puntuación.',
            '**PR load · 25%** and **issue load · 15%.** Each queue is measured separately per 1,000 stars, with a floor of 100 stars. Higher density costs points. Small and large projects can have identical queues and different scores.'),
          copy('**Equilibrio · 15 %**. Divide PRs abiertos entre issues abiertos, con un mínimo de un issue en el divisor. Por encima de 0,5 baja la puntuación. **Frescura · 10 %** mide qué parte de la cola ha tenido actividad en los últimos 60 días.',
            '**Balance · 15%.** Divide open PRs by open issues, using at least one issue in the denominator. The score declines above 0.5. **Freshness · 10%** measures the share of the open queue active in the past 60 days.')),
        topic('warnings', copy('Colores, alertas y concentración de trabajo', 'Colors, warnings and concentration of work'),
          copy('Verde desde 70, ámbar de 40 a 69 y rojo por debajo de 40. Dos avisos tienen prioridad sin cambiar la cifra. Más de 50 PRs y más de 1,2 por issue sugieren un atasco de revisión o integración continua (CI). Más del 60 % de la cola inactiva y menos del 40 % de absorción indican estancamiento.',
            'Green starts at 70, amber spans 40–69 and red is below 40. Two warnings take priority without changing the number. Over 50 PRs and more than 1.2 per issue suggest review or continuous integration (CI) pressure. Over 60% stale work and under 40% absorption flag stagnation.'),
          copy('Un repo sin cola, entradas ni cierres en 30 días se marca como estable sin actividad reciente. En **Bus Factor**, comprueba cuántos commits se analizaron. Con al menos cinco, se avisa si los dos primeros autores superan el 70 %. Contrasta con las revisiones antes de sacar conclusiones.',
            'A repository with no backlog, arrivals or closures in 30 days is marked stable with no recent activity. For **Bus factor**, check the commit sample size. With at least five commits, a warning appears if the top two authors account for over 70%. Check reviews before drawing conclusions.')),
        topic('charts', copy('Evolución y simulador', 'History and simulator'),
          copy('Elige el periodo en **Evolución**. Salud compara la nota y sus pilares. Métricas brutas enseña cuántos elementos estaban abiertos. Flujo por tramo compara entradas y salidas durante cada intervalo. Eventos de PRs permite investigar un día. En la zona sombreada faltan datos y un cero aparente puede deberse a la muestra.',
            'Choose a period in **History**. Health compares the score and pillars. Raw metrics shows how many items were open. Flow by interval compares arrivals and departures in each time slice. PR events lets you investigate a day. Shaded areas lack coverage and apparent zeros may reflect missing data.'),
          copy('En **Simulador**, ajusta PRs, issues, absorción y porcentaje estancado. Compara los puntos de cada pilar antes y después. Prueba los tres escenarios rápidos por separado y pulsa **Restablecer valores reales** entre pruebas. Las proyecciones no cambian GitHub ni tu historial.',
            'In **Simulator**, adjust PRs, issues, absorption and stale percentage. Compare each pillar’s points before and after. Try the three presets separately and use **Reset to actual values** between runs. Projections leave GitHub and your local history unchanged.')),
      ],
    },
    {
      id: 'events', title: tr('Eventos de PRs'), icon: GitPullRequest, demo: 'health',
      intro: copy('En Radiografía → Evolución → Eventos de PRs puedes averiguar si una caída de la cola se debe a más cierres, menos entradas o ambas cosas.',
        'Go to Repo health → History → PR events to tell whether a smaller queue comes from more closures, fewer arrivals or both.'),
      topics: [
        topic('balance', copy('Reconstruir el balance de un día', 'Reconstruct a day’s net change'),
          copy('Elige 7 o 14 días. Pulsa un día o usa las flechas. La línea azul estima la cola al final de cada día UTC. Las reaperturas pueden alterar la reconstrucción. Con token, cambia **Hasta** para retroceder en el tiempo.',
            'Select 7 or 14 days. Pick a day or use the arrows. The blue line estimates the queue at the end of each UTC day. Reopened PRs can affect the reconstruction. With a token, change **Until** to look further back.'),
          copy('**8 entradas − 10 integrados − 4 cerrados sin merge = 6 PRs menos.** Cada merge ya cuenta como cierre. Si falta la clasificación, usa el total de cierres y evita suponer cuántos se integraron.',
            '**8 arrivals − 10 merged − 4 closed without merging = 6 fewer PRs.** Each merge already counts as a closure. If classification is missing, use total closures and leave the merge count unknown.')),
        topic('investigate', copy('Investigar picos y lotes de integración', 'Investigate spikes and integration batches'),
          copy('Los puntos blancos señalan cambios bruscos de ritmo. Compara con los siete días completos anteriores. El último día puede estar incompleto. Activa **Excluir lotes de integración** para retirar PRs agrupadores por título y seguir contando los PRs individuales.',
            'White dots flag sudden changes in pace. Compare against the previous seven complete days. The last day may be partial. Enable **Exclude integration batches** to remove grouping PRs by title while keeping individual PRs in the count.'),
          copy('Con token, pulsa **Investigar** para revisar hasta 1.000 cierres. Distingue a quien abrió el PR de quien lo cerró. Fíjate en los que llevaban más de 14 días abiertos y en concentraciones de diez o más cierres en cinco minutos. Verifica las referencias del lote y los enlaces de GitHub antes de atribuir una causa.',
            'With a token, select **Investigate** to inspect up to 1,000 closures. Distinguish the PR author from whoever closed it. Look for PRs open longer than 14 days and clusters of ten or more closures in five minutes. Check batch references and GitHub links before attributing a cause.')),
      ],
    },
    {
      ...profile, demo: 'profile', image: new URL('../../docs/screenshots/radar.jpg', import.meta.url).href,
      intro: copy('Compara dónde llega el trabajo y dónde se resuelve. El radar estima la atención con cierres, sin medir horas ni esfuerzo individual.',
        'Compare where work arrives with where it gets resolved. The radar estimates attention from closures. It cannot measure hours or individual effort.'),
      topics: [
        topic('selection', copy('Crear un grupo de proyectos', 'Build a set of projects'),
          copy('Escribe el nombre de usuario u organización, pulsa **Cargar repos** y revisa la selección. Marca al menos dos y pulsa **Analizar seleccionados**. Espera a que dos análisis terminen correctamente para que aparezca el radar.',
            'Enter a user or organization name, select **Load repos** and review the selection. Check at least two and select **Analyze selected**. The radar appears once two analyses succeed.'),
          copy('El resumen indica la salud media, los extremos y los PRs abiertos. Abre un informe de la lista inferior para investigar un proyecto. Puedes enviar el conjunto al Comparador o pasar al Monitor Bot con la organización ya indicada.',
            'The summary shows average health, the highest and lowest scores and open PRs. Open a report from the list below to investigate a project. You can send the set to Compare or open Bot monitor with the organization filled in.')),
        topic('radar', copy('Leer el radar de atención', 'Read the attention radar'),
          copy('Con token o en la demo, el Radar empieza en **Humanos**. Cambia a **Bots** o **Todos** para filtrar la matriz, el flujo y los autores compartidos. Cada cierre cuenta para quien cierra o fusiona y cada commit para su autor. Abre **Automatización por repositorio** para consultar los cierres sin responsable identificado. Solo se incluyen en Todos.',
            'With a token or in the demo, the radar starts on **Humans**. Choose **Bots** or **All** to filter the matrix, flow and shared contributors. Closures count for whoever closes or merges the item, commits for their author. Expand **Automation by repository** to see unidentified closures. Only All includes them.'),
          copy('Alterna entre cierres y demanda en la barra superior. Si un proyecto recibe el 40 % de las entradas y registra el 20 % de los cierres, su diferencia es de 20 puntos porcentuales. Revisa su cola antes de decidir si necesita ayuda.',
            'Switch between closures and demand in the top bar. If a project receives 40% of incoming items and accounts for 20% of closures, the gap is 20 percentage points. Check its backlog before deciding whether it needs help.'),
          copy('En la matriz, a la derecha hay más cierres equivalentes a 30 días y arriba hay mejor salud. Una burbuja grande indica más PRs e issues abiertos. El corte vertical se adapta al conjunto y el horizontal está en 70. Abajo a la derecha hay mucha actividad con poca salud. Abajo a la izquierda, pocos cierres y una cola que merece revisión.',
            'In the matrix, right means more closures at a 30-day equivalent rate and up means better health. Larger bubbles mean more open PRs and issues. The vertical divider adapts to the group and the horizontal one sits at 70. Lower right means high activity with poor health. Lower left means few closures and a queue worth checking.'),
          copy('Pulsa un repo para ocultarlo o mostrarlo. **Aislar** o un doble clic lo deja solo. Las proporciones se recalculan entre los visibles. Si un proyecto pasa al 100 % al aislarlo, solo ha cambiado la selección.',
            'Select a repository to hide or show it. **Isolate** or double-click to keep just one. Shares are recalculated among visible projects. When an isolated project reaches 100%, only the selection has changed.')),
        topic('developers', copy('Reproducir el periodo y ver autores compartidos', 'Play back a period and find shared contributors'),
          copy('Elige el intervalo y pulsa reproducir. Ajusta la velocidad, activa estelas o arrastra el marcador para comparar posiciones. **Flujo en el tiempo** muestra seis semanas de reparto. Para el historial real entre repos se necesita token.',
            'Choose a period and press play. Adjust speed, enable trails or drag the scrubber to compare positions. **Flow over time** shows six weeks of activity shares. Live history across repositories requires a token.'),
          copy('En **Desarrolladores compartidos**, elige un periodo y activa **Solo compartidos**. Ordena por repos, commits o porcentaje y revisa en qué proyectos visibles participó cada autor. Al ocultar un repo, un autor puede dejar de cumplir el mínimo de dos.',
            'In **Shared developers**, select a period and enable **Shared only**. Sort by repository count, commits or share and see where each author contributed. Hiding a project can take an author below the two-repository minimum.')),
      ],
    },
    {
      ...compare, demo: 'compare',
      intro: copy('Elige la métrica que responde a tu pregunta. Un proyecto puede tener la cola más larga y a la vez estar reduciéndola más rápido que los demás.',
        'Choose a metric that answers your question. A project can have the longest queue and still be shrinking it faster than its peers.'),
      topics: [
        topic('compare-chart', copy('Elegir proyectos y comparar dos', 'Choose projects and compare a pair'),
          copy('Usa **Añadir** para un repo o **Escanear** para buscar varios de una cuenta. También puedes añadir desde Radiografía. Con resultados visibles, vuelve a abrir el panel superior para gestionar la lista. Revisa los errores de carga antes de interpretar el promedio.',
            'Use **Add** for one repository or **Scan** to find several from one account. You can also add a report from Repo health. Reopen the top panel to manage the list once results appear. Check for failed analyses before interpreting the average.'),
          copy('Selecciona **Cara a cara**, elige dos proyectos y cambia de métrica. Pulsa una barra para abrir el informe. Vuelve al Comparador y pulsa **Ver todos** para recuperar el conjunto.',
            'Select **Head to head**, choose two projects and switch metrics. Select a bar to open the report. Return to Compare and use **View all** to restore the full set.')),
        topic('metrics', copy('Elegir una métrica y ordenar la tabla', 'Choose a metric and sort the table'),
          copy('Empieza por **PRs abiertos** para dimensionar el trabajo de revisión. Usa **Absorción 30d** para saber si el equipo sigue el ritmo y la cola estancada para detectar trabajo antiguo. El ratio PR/issue compara las dos colas. Las estrellas dan contexto sobre popularidad.',
            'Start with **Open PRs** to gauge review volume. Use **30d absorption** to see whether the team is keeping up and the stale share to spot older work. The PR/issue ratio compares the two queues. Stars give popularity context.'),
          copy('Para comparar escalas, usa PRs por 1.000 estrellas o **presión ponderada**. Esta última cuenta dos veces cada PR y una vez cada issue por cada 1.000 estrellas, con un mínimo de 100 estrellas. Una barra más larga significa más presión.',
            'For different project sizes, use PRs per 1,000 stars or **weighted pressure**. The latter counts each PR twice and each issue once per 1,000 stars, with a 100-star floor. A longer bar means greater pressure.'),
          copy('Pulsa una cabecera para ordenar y vuelve a pulsarla para invertir el orden. **Columnas adicionales** permite ampliar la tabla. En Evolución, un guion indica que falta una medición comparable. Abre el detalle de una fila para ver el desglose.',
            'Select a column header to sort and select it again to reverse the order. **Additional columns** expands the table. In History, a dash means a comparable measurement is missing. Open a row’s details to see the breakdown.')),
        topic('lists', copy('Volver a analizar la misma lista', 'Reanalyze the same list'),
          copy('Pulsa **Guardar lista actual**, escribe un nombre y guarda. Al pulsar su nombre se cargan los repos de nuevo. La lista conserva nombres, no una copia congelada de los resultados. Eliminarla afecta solo a la lista local.',
            'Select **Save current list**, enter a name and save. Select the list name to load those repositories again. Lists store repository names, so results can change. Deleting a list only removes the local selection.')),
      ],
    },
    {
      ...bot, demo: 'bot', image: new URL('../../docs/screenshots/bot.jpg', import.meta.url).href,
      intro: copy('Para evaluar AutoCraft, separa dos preguntas. ¿Qué ha hecho la cuenta? ¿Cómo ha cambiado la cola de todo el equipo durante el mismo periodo?',
        'To evaluate AutoCraft, ask two questions separately. What did the account do? How did the entire team’s queue change over the same period?'),
      topics: [
        topic('scope', copy('Definir identidad, alcance y fechas', 'Set identity, scope and dates'),
          copy('Abre **Bot, repos y fechas**. Introduce autocraft-bot[bot], un usuario o una app como app/dependabot. Limita la consulta a una organización o a propietario/repo. En una organización puedes filtrar por nombre o lenguaje, revisar forks y archivados y seleccionar hasta 12 repos.',
            'Open **Bot, repos and dates**. Enter autocraft-bot[bot], a username or an app such as app/dependabot. Scope the query to an organization or owner/repo. For an organization you can filter by name or language, review forks and archived projects and select up to 12 repositories.'),
          copy('Elige un periodo o fija fechas y horas locales con **Personalizado**. **Monitorizar** consulta GitHub. Si estás practicando, usa **Aplicar al Demo** para mantener los datos simulados. Sin token la muestra puede limitarse a los 100 resultados más recientes por consulta.',
            'Choose a preset or set local dates and times with **Custom**. **Monitor** queries GitHub. When practicing, use **Apply to demo** to keep simulated data. Without a token the sample may be limited to the latest 100 results per query.')),
        topic('route', copy('Seguir el trabajo del bot', 'Follow the bot’s work'),
          copy('Revisa la actividad directa y los PRs aún en curso. En **Mapa animado de ruta**, pulsa **Reproducir ruta**. Cada estación es un repo. Los colores distinguen creación, merge, issues y clasificación. Arrastra la línea de tiempo o baja la velocidad para revisar una acción.',
            'Check direct activity and PRs still in progress. In **Animated route map**, select **Play route**. Each station is a repository. Colors distinguish creation, merges, issues and triage. Drag the timeline or slow down playback to inspect an action.'),
          copy('Activa **Solo saltos** para omitir acciones consecutivas en el mismo repo. Las estelas y cometas muestran la secuencia registrada. Un salto no mide tiempo de trabajo ni implica que se haya terminado la tarea anterior.',
            'Enable **Jumps only** to skip consecutive actions in the same repository. Trails and comets show the recorded sequence. A jump does not measure work time or imply that the previous task finished.'),
          copy('En **Actividad en el tiempo**, agrupa por tipo o por repo para localizar picos. En **Registro de trabajo**, busca el título o número y consulta el enlace del evento real. Comprueba los filtros de repos, que se comparten entre vistas.',
            'In **Activity over time**, group by type or repository to find spikes. In **Work log**, search for a title or number and follow the live event link. Check the repository filters shared across views.')),
        topic('cleanup', copy('Comprobar si disminuye el backlog', 'Check whether the backlog is shrinking'),
          copy('En **Saneamiento del Backlog**, con token o en la demo, compara la cuenta seleccionada y **Comunidad** en los repos de la matriz. Los PRs fusionados se asignan al autor. Una issue resuelta cuenta para el autor del PR que la cerró o, si no hay PR, para quien la cerró. Los gráficos comparan contribuciones observables y no prueban causalidad.',
            'Under **Backlog cleanup**, with a token or in the demo, compare the selected account with **Community** across the matrix repositories. Merged PRs count for their authors. A resolved issue counts for the author of the PR that closed it or, without a PR, for the closing actor. The charts compare observed contributions and cannot establish causation.'),
          copy('Elige **Global** para analizar la cola de todos los autores. Selecciona PRs reales, issues o ambos. Los contadores directos del bot incluyen los lotes que puedes excluir del análisis de la cola.',
            'Choose **Global** to analyze the backlog across all authors. Select real PRs, issues or both. Direct bot totals include batches that you can exclude from queue analysis.'),
          copy('Si se crean PRs temporales para integrar grupos de cambios, configura hasta tres patrones de título separados por comas, por ejemplo Integration batch. Revisa los lotes apartados. Un filtro muy amplio podría ocultar PRs normales.',
            'If temporary PRs integrate groups of changes, configure up to three comma-separated title patterns such as Integration batch. Review the excluded batches. A broad filter can hide regular PRs.'),
          copy('En **Flujo y % absorción**, compara entradas y salidas con la referencia del 100 %. Después comprueba **Backlog acumulado**. Si entran 20 PRs y salen 25, la cola baja en cinco aunque algunos se hayan cerrado sin merge. Revisa por separado el porcentaje integrado.',
            'In **Flow and absorption %**, compare incoming and resolved work against the 100% reference. Then check **Cumulative backlog**. If 20 PRs arrive and 25 leave, the queue shrinks by five even if some closed without merging. Check the merge percentage separately.')),
        topic('milestones', copy('Interpretar hitos y cobertura', 'Interpret milestones and coverage'),
          copy('En **Hitos**, comprueba el inicio del bot y del proceso de integración por lotes. Amplía el intervalo para incluir días antes y después. Cambiar manualmente el inicio recalcula la comparación y las marcas. En vivo, la tabla por repo conserva el corte original de la consulta.',
            'Under **Milestones**, check when the bot and the merge train started. Widen the range to include days on both sides. Adjusting the start manually updates the comparison and markers. For live data, the repository table keeps the original query cutoff.'),
          copy('Ordena la matriz por mejora de absorción o cobertura del bot. Aísla un repo y comprueba su informe. Si la cola baja justo después del hito, contrasta cambios en las entradas, cierres humanos y lotes antes de atribuir la mejora al bot.',
            'Sort the matrix by absorption improvement or bot coverage. Isolate a repository and inspect its report. If the queue drops just after the milestone, check changes in intake, human closures and batches before crediting the bot.')),
      ],
    },
    {
      ...atlas, demo: 'atlas', image: new URL('../../docs/screenshots/atlas.jpg', import.meta.url).href,
      intro: copy('Explora hasta doce repositorios con la misma escala. Empieza por localizar un módulo grande y comprueba después si también cambia con frecuencia.',
        'Explore up to twelve repositories on one scale. Locate a large module, then check whether it also changes often.'),
      topics: [
        topic('load', copy('Cargar código y elegir qué contar', 'Load code and choose what to count'),
          copy('Añade un repo, elige varios en Usuario / Org o importa una lista. En **Omitir carpetas al cargar**, escribe nombres separados por comas como vendor, dist. Las carpetas omitidas quedan fuera del recuento. Usa las mismas exclusiones en los proyectos que compares.',
            'Add a repository, pick several in User / Org or import a list. Under **Exclude folders when loading**, enter comma-separated names such as vendor, dist. Excluded folders are left out of the count. Apply the same exclusions to projects you compare.'),
          copy('Alterna entre líneas, líneas sin vacías, bytes y archivos. Las líneas sin vacías incluyen comentarios. El recuento lee texto de hasta 1 MB por archivo y omite binarios y enlaces simbólicos. Una cifra con + o un aviso de cobertura parcial indica que faltan datos. Espera al 100 % antes de citar un recuento exacto.',
            'Switch between lines, nonblank lines, bytes and files. Nonblank lines include comments. Line counting reads text files up to 1 MB each and skips binaries and symbolic links. A + sign or partial coverage notice means data is missing. Wait for 100% before quoting an exact line count.')),
        topic('map', copy('Moverse por el mapa 2D y 3D', 'Navigate the 2D and 3D maps'),
          copy('Las esferas representan repos y carpetas. El color marca la profundidad y los anillos muestran lenguajes. Los cuadrados en 2D y los cubos en 3D son archivos. Pulsa una esfera para desplegarla. Un grupo +N reúne archivos que puedes abrir por separado.',
            'Spheres represent repositories and folders. Color marks depth and rings show languages. Squares in 2D and cubes in 3D are files. Click a sphere to expand it. A +N group contains files you can reveal separately.'),
          copy('Usa la rueda para acercarte, arrastra nodos para fijarlos y suéltalos con **Soltar fijos**. Gravedad los atrae al centro. **Encuadrar** recupera la vista general. Pulsa una ficha superior para ocultar el repo o haz doble clic para aislarlo.',
            'Use the wheel to zoom, drag nodes to pin them and use **Unpin** to release them. Gravity draws nodes toward the center. **Fit view** restores the overview. Click a repository chip to hide it or double-click to isolate it.'),
          copy('**Desplegar** en la barra superior abre un nivel en todos los repos visibles. Selecciona una carpeta y usa **Desplegar +1**, **Toda la rama** o **Colapsar rama** para actuar solo en ella. Colapsar oculta el contenido. **Omitir carpeta** también lo resta de los totales. Pulsa la carpeta omitida para restaurarla.',
            '**Expand** in the top toolbar opens one level across visible repositories. Select a folder and use **Expand +1**, **Entire branch** or **Collapse branch** to work inside it. Collapsing hides contents. **Exclude folder** also subtracts them from totals. Select an excluded folder to restore it.')),
        topic('inspector', copy('Encontrar archivos y abrir el visor', 'Find files and open the viewer'),
          copy('Busca una ruta o usa **Ctrl+K**. El **Inspector** muestra la ruta, los totales, los lenguajes y el contenido directo. Usa la ruta para subir de nivel. Pasa el puntero por un archivo para previsualizarlo o haz doble clic para abrirlo. Puedes buscar dentro del código y ver imágenes, audio, vídeo o modelos compatibles.',
            'Search for a path or use **Ctrl+K**. The **Inspector** shows the path, totals, languages and direct contents. Use the path to move up. Hover over a file to preview it or double-click to open it. Search within code and view supported images, audio, video or models.'),
          copy('**Ordenar por tamaño** distribuye los elementos de mayor a menor en dos cuadrículas centradas, con repositorios y carpetas arriba y archivos abajo. Cada cuadrícula ajusta sus filas y columnas al número de elementos visibles. Filtra por lenguaje en la leyenda y vuelve a pulsarlo para retirar el filtro. **Rayos X** atenúa los demás lenguajes. **Tour** recorre los módulos más grandes o los archivos más activos en Calor.',
            '**Sort by size** orders items from largest to smallest in two centered grids, with repositories and folders above files. Each grid adjusts its rows and columns to the number of visible items. Filter by language in the legend and click it again to clear the filter. **X-ray** dims other languages. **Tour** visits the largest modules or the most active files in Heat.')),
        topic('heat', copy('Calor y evolución del código', 'Heat and code history'),
          copy('**Calor · 30 d** empieza con hasta 30 commits por repo. Amplía la muestra si hay más. Cada commit cuenta una vez por ruta. Azul significa cero cambios, naranja de uno a cinco y rojo seis o más. Gris significa desconocido. El Inspector ordena los archivos por bytes × commits.',
            '**Heat · 30d** starts with up to 30 commits per repository. Expand the sample if more are available. Each commit counts once per path. Blue means zero changes, orange one to five and red six or more. Gray means unknown. The Inspector ranks files by bytes × commits.'),
          copy('En **Evolución**, pulsa reproducir o arrastra por las barras. Su altura refleja los bytes totales. Cada repo aparece desde su primer commit y conserva su última versión muestreada hasta la siguiente. Se toman hasta diez versiones por repo, por lo que pueden faltar cambios intermedios.',
            'In **History**, press play or drag across the bars. Height shows total bytes. Each repository appears from its first commit and holds its last sampled version until the next. Up to ten versions per repository are sampled, so intermediate changes may be missing.')),
        topic('walk', copy('Recorrer la galería en primera persona', 'Walk through the first-person gallery'),
          copy('En **Recorrer**, entra por la puerta de un repo. Usa el ratón para mirar, **WASD** o flechas para moverte, Mayús para correr, Espacio para saltar y C para agacharte. Apunta a una puerta o archivo y pulsa **E** o Intro. B vuelve a la sala anterior o superior. Esc libera el ratón.',
            'In **Walk**, enter a repository through its door. Look with the mouse, move with **WASD** or the arrow keys, sprint with Shift, jump with Space and crouch with C. Aim at a door or file and press **E** or Enter. B returns to the parent room or lobby. Esc releases the mouse.'),
          copy('Pulsa **M** para el plano y el árbol, **T** para teletransportarte, **Tab** para la vista aérea, **I** para el Inspector y **L** para la iluminación. En el recorrido automático puedes pausar, avanzar, retroceder o terminar la visita.',
            'Press **M** for the floor plan and tree, **T** to teleport, **Tab** for an aerial view, **I** for the Inspector and **L** for lighting. During an automatic tour you can pause, move between stops or end the tour.')),
      ],
    },
    {
      id: 'history', title: tr('Historial y exportación'), icon: History,
      intro: copy('Evolución reconstruye actividad de GitHub. ¿Qué ha cambiado? compara dos consultas realizadas en este navegador.',
        'History reconstructs GitHub activity. What changed? compares two measurements made in this browser.'),
      topics: [
        topic('snapshots', copy('Comparar dos mediciones', 'Compare two measurements'),
          copy('Completa un análisis real. Pulsa **Actualizar** en el informe o repite el análisis tras 15 minutos. Abre **¿Qué ha cambiado?** para identificar qué pilares movieron la nota. Solo cuentan las dos últimas mediciones completas y nuevas. Las demos llevan su propia comparación ficticia.',
            'Complete a live analysis. Select **Refresh** in the report or repeat the analysis after 15 minutes. Open **What changed?** to see which pillars moved the score. Only the two latest fresh, complete measurements count. Demos have their own simulated comparisons.'),
          copy('Para comparar un bot, repite identidad, alcance, selección, periodo, fuente y cobertura. Las fechas personalizadas deben coincidir exactamente. Vuelve a mostrar todos los repos. La caché, los errores, las muestras parciales y el simulador no generan una segunda medición.',
            'For a bot comparison, repeat the identity, scope, selection, period, source and coverage. Custom dates must match exactly. Show all repositories again. Cached reads, errors, partial samples and simulator changes do not create a second measurement.')),
        topic('share', copy('Compartir una imagen o un informe', 'Share an image or report'),
          copy('En Radiografía usa **Copiar resumen** para enviar texto. En un informe, el Comparador o Tamaño repos, abre **Tarjeta PNG**, elige un tema y revisa la vista previa. Copia la imagen o descárgala. Si el portapapeles falla, usa la descarga.',
            'In Repo health, use **Copy summary** for plain text. From a report, Compare or Repo size, open **PNG card**, pick a theme and check the preview. Copy the image or download it. If clipboard access fails, use the download.'),
          copy('Una imagen conserva las cifras visibles en ese momento. Tras analizar un repo real, su enlace con **?repo=** vuelve a consultar el proyecto con los permisos del destinatario. No reproduce todos tus filtros. Revisa nombres y datos privados antes de compartir.',
            'An image preserves the figures at that moment. After a live analysis, the **?repo=** link looks up the project with the recipient’s permissions. It does not reproduce every filter. Review private names and data before sharing.')),
      ],
    },
    {
      id: 'token', title: tr('Cuota y privacidad'), icon: KeyRound,
      intro: copy('Puedes probar los cinco modos con datos simulados sin iniciar sesión. Para consultas reales, cada persona decide si añade su propio token de GitHub.',
        'Try all five modes with simulated data without signing in. For live queries, each person chooses whether to add their own GitHub token.'),
      topics: [
        topic('quota', copy('Cuándo usar un token', 'When to use a token'),
          copy('Empieza sin token para repositorios públicos. Pulsa **API** para revisar la cuota y la renovación. Las búsquedas y las consultas generales tienen límites distintos. Reducir el número de repos o el periodo ayuda. Las respuestas guardadas se reutilizan durante 15 minutos.',
            'Start without a token for public repositories. Select **API** to check quota and reset information. Search and general requests have separate limits. Try fewer repositories or a shorter period. Cached responses are reused for 15 minutes.'),
          copy('Para consultas GraphQL, historial entre repos, detalle de cierres y saneamiento en vivo, abre **GitHub Token**. Crea en GitHub un token con el mínimo acceso de lectura necesario y fecha de caducidad. Pégalo solo en el cuadro de la aplicación de confianza, guarda y repite la consulta.',
            'For GraphQL queries, cross-repository history, closure details and live backlog cleanup, open **GitHub Token**. Create a token on GitHub with an expiry date and the minimum read access needed. Paste it only into the trusted app’s token dialog, save and repeat the query.')),
        topic('privacy', copy('Dónde se guardan los datos y cómo borrarlos', 'Where data is saved and how to remove it'),
          copy('El navegador consulta GitHub directamente. El token se guarda sin cifrar en **localStorage**. Evita equipos compartidos. Nunca lo pongas en enlaces, capturas ni mensajes. Usa **Token activo → Eliminar token** para quitarlo del navegador. Si se ha expuesto, revócalo también en GitHub.',
            'The browser queries GitHub directly. The token is stored unencrypted in **localStorage**. Avoid shared devices. Keep it out of links, screenshots and messages. Use **Active token → Remove token** to remove it from this browser. If exposed, revoke it on GitHub too.'),
          copy('**Guía → Historial de cambios → Borrar historial de cambios** pide confirmación y mantiene listas, caché y token. La opción **Caché** del mapa gestiona recuentos por versión de archivo. Para eliminar también informes, búsquedas, listas e idioma, borra los datos del sitio en el navegador.',
            '**Guide → Change history → Clear change history** asks for confirmation and keeps lists, cache and token. **Cache** in the map manages counts by file version. To erase saved reports, searches, lists and language as well, clear site data in your browser.')),
      ],
    },
    {
      id: 'help', title: tr('Problemas frecuentes'), icon: CircleHelp,
      intro: copy('Prueba el mismo modo con una demo. Si funciona, revisa la consulta, los permisos y la cobertura antes de repetir el análisis.',
        'Try the same mode with a demo. If it works, check the query, permissions and coverage before running the analysis again.'),
      topics: [
        topic('errors', copy('GitHub no devuelve resultados', 'GitHub returns no results'),
          copy('**404**. Verifica propietario y nombre del repositorio y comprueba que puedes abrirlo en GitHub. En un repo privado, revisa el acceso del token. **401**. Retira o sustituye el token caducado o inválido. **403 o 429**. Lee el aviso y revisa cuota y permisos. Si se alcanzó un límite, espera al reinicio antes de reintentar.',
            '**404.** Check the owner and repository name and open it on GitHub. For a private repository, check token access. **401.** Remove or replace an invalid or expired token. **403 or 429.** Read the message and check quota and permissions. If a limit was reached, wait for the reset before retrying.')),
        topic('gaps', copy('Faltan datos o los totales no coinciden', 'Data is missing or totals differ'),
          copy('Si falta el radar, comprueba que haya dos informes válidos. Si faltan eventos, quita filtros, verifica las fechas y revisa la cobertura. En periodos de mucha actividad, el registro del bot puede mostrar solo una muestra representativa. Usa los indicadores del informe para los totales.',
            'If the radar is missing, check for two valid reports. For missing events, clear filters and check dates and coverage. During busy periods the bot log may contain a representative sample only. Use report indicators for totals.')),
        topic('graphics', copy('El mapa se ve vacío o va lento', 'The map looks empty or runs slowly'),
          copy('Quita los filtros de lenguaje y nivel, muestra todos los repos y pulsa **Encuadrar**. Si un árbol grande está incompleto, abre la carpeta pendiente para cargarla. Si falla 3D, vuelve a 2D. Prueba con un solo repo y excluye carpetas generadas antes de cargarlo.',
            'Clear language and depth filters, show all repositories and select **Fit view**. For a large incomplete tree, expand a pending folder to load it. If 3D fails, return to 2D. Try one repository and exclude generated folders before loading it.')),
      ],
    },
  ];
}

const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

export function searchGuide(chapters: GuideChapter[], query: string) {
  const phrase = normalize(query).trim().replace(/\s+/g, ' ');
  if (!phrase) return [];
  const words = phrase.split(' ');
  return chapters.flatMap(chapter =>
    [{ id: chapter.id, title: chapter.title, paragraphs: [chapter.intro] }, ...chapter.topics]
      .flatMap(item => {
        const title = normalize(item.title);
        const content = normalize([item.title, ...item.paragraphs].join(' ')).replaceAll('**', '');
        if (!words.every(word => content.includes(word))) return [];
        const priority = title === phrase ? 3 : title.includes(phrase) ? 2 : content.includes(phrase) ? 1 : 0;
        return [{ id: item.id, title: item.title, chapter: chapter.title, priority }];
      })
  ).sort((a, b) => b.priority - a.priority);
}
