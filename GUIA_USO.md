# Guía rápida de RepoPulse

Abre la [guía completa](https://analizador-repos.vercel.app/guide.html) para buscar un tema, consultar las capturas y probar los ejemplos. También encontrarás el botón **Guía completa** al final de la guía rápida de la aplicación.

La primera vez, abre **EN** en la cabecera y elige **Español**. El navegador recordará tu elección. Para volver al inglés, abre **ES** y elige **English**.

Pulsa **Guía** en la cabecera. Elige una sección para ver tres pasos y despliega solo las preguntas que te interesen. Las **demos** usan datos simulados y funcionan sin conexión.

| Quiero… | Sección | Primer paso |
| --- | --- | --- |
| Entender la salud de un repo | **Radiografía** | Pega su URL y pulsa **Analizar**. |
| Ver dónde trabaja un equipo | **Usuario / Org** | Pulsa **Cargar repos** y analiza al menos dos. |
| Comparar proyectos | **Comparador** | Añade repos o escanea una cuenta. |
| Seguir a un bot | **Monitor Bot** | Escribe el bot, elige fechas y pulsa **Monitorizar**. |
| Ver qué archivos crecen o cambian | **Tamaño repos** | Añade un repo y elige **Calor** o **Evolución**. |

**¿Han bajado los PRs de golpe?** Abre **Radiografía → Evolución → Eventos de PRs**. Elige el día y compara entradas, merges y cierres sin merge.

## Paso a paso

<details>
<summary><strong>Radiografía · Encontrar el freno y probar una mejora</strong></summary>

1. Escribe `usuario/repo` o su URL. **Recientes** recupera consultas anteriores.
2. En **Resumen**, localiza el principal freno. En **Pilares → Ver fórmulas**, consulta cuánto aporta cada métrica.
3. En **Simulador**, ajusta PRs, issues, absorción o cola estancada. **Restablecer valores reales** deshace los ajustes.

En **Evolución**, usa **Salud** para seguir la nota, **Métricas brutas** para ver la cola y **Flujo por tramo** para comparar entradas y salidas. Una zona ámbar indica que faltan datos.

</details>

<details>
<summary><strong>Usuario / Org · Interpretar el Radar</strong></summary>

1. Elige una cuenta, marca dos o más repos y pulsa **Analizar seleccionados**.
2. En la matriz, más a la derecha indica más cierres y más arriba, mejor salud. Una burbuja grande representa más PRs e issues abiertos.
3. Pulsa **Aislar** para centrarte en un proyecto o **↗** para abrir su radiografía. **Volver al Radar** conserva los filtros.

**Flujo en el tiempo** muestra seis semanas de atención. **Desarrolladores compartidos** identifica quién contribuye a varios repos visibles. La atención se estima a partir de los cierres.

</details>

<details>
<summary><strong>Comparador · Contrastar dos repos y guardar la lista</strong></summary>

1. Usa **Añadir** o **Escanear**. Con resultados en pantalla, recupera el formulario desde **Añadir o gestionar repos**.
2. Elige la métrica. **Cara a cara** centra la gráfica en dos repos y **Ver todos** recupera el conjunto. Pulsa una barra para abrir la radiografía.
3. Pulsa **Guardar lista actual** y dale un nombre. La lista se guarda en este navegador.

Ordena la tabla por **Evolución**. Un guion indica que falta una comparación. **Columnas adicionales** permite elegir otras métricas.

</details>

<details>
<summary><strong>Monitor Bot · Separar las acciones del bot de la cola del equipo</strong></summary>

1. Indica el bot, la app o el usuario. Puedes limitar el análisis a un repo o elegir hasta 12 de una organización.
2. Elige un periodo o usa **Personalizado** para fijar fechas y horas. Pulsa **Monitorizar**.
3. Consulta **Registro de trabajo** para ver acciones concretas, **Actividad en el tiempo** para ver cuándo ocurrieron y **Mapa animado de ruta** para seguir los saltos entre repos.

Con token, **Saneamiento del Backlog → Backlog acumulado** muestra la cola de todo el equipo. Selecciona **PRs reales** o **Issues**, ajusta los **Hitos** y revisa los títulos de lote excluidos. El filtro de repos se comparte entre las vistas.

</details>

<details>
<summary><strong>Tamaño repos · Actividad y evolución en 2D y 3D</strong></summary>

1. Abre hasta doce repos o prueba la demo de cinco. Pulsa una esfera para desplegar su contenido y elige una métrica de tamaño.
2. En **Calor · 30 d**, cada commit suma una vez por archivo y carpeta. El azul señala cero cambios, el naranja de uno a cinco y el rojo seis o más. En el Inspector, pulsa un archivo para localizarlo. Se ordenan por bytes × commits.
3. En **Evolución**, pulsa ▶ o arrastra por las barras. La altura indica el tamaño conjunto y los anillos muestran la distribución de lenguajes por bytes. Los repos aparecen desde su primer commit. Cada uno conserva la última versión de la muestra hasta que llega la siguiente.

Las dos vistas consultan GitHub al abrirlas y reutilizan datos durante 15 minutos. Calor comienza con hasta 30 commits recientes por repo. **Ver más** amplía la muestra. Si GitHub omite archivos o falta revisar commits, el gris indica actividad desconocida. Evolución usa hasta diez versiones por repo de la rama analizada. Los cambios entre versiones pueden quedar fuera de la muestra.

</details>

## Consultas rápidas

<details>
<summary><strong>¿Por qué bajaron los PRs?</strong></summary>

En **Radiografía → Evolución → Eventos de PRs**, elige 7 o 14 días. La línea azul estima la cola al final de cada día en UTC. Las reaperturas pueden afectar a la estimación.

- **Balance** equivale a entradas menos cierres. Si entran 8 PRs, se integran 10 y se cierran otros 4 sin merge, quedan 6 menos.
- **Excluir lotes de integración** omite títulos como `Integration batch` o `integration-batch`. Los PRs individuales siguen contando.
- Con token, **Hasta** permite volver a una fecha anterior e **Investigar** consulta hasta 1.000 cierres del día. Sin token se usa la muestra disponible. El detalle separa autores y responsables del cierre, e indica cuántos PRs llevaban más de 14 días abiertos.

Los puntos blancos indican cambios de ritmo frente a los siete días completos anteriores. Se señalan caídas de entradas a la mitad con una media previa de al menos 5, o picos que duplican las entradas o cierres con un mínimo de 10. Los días parciales quedan fuera de las alertas por pocas entradas. Los cierres sin merge se comparan con el día anterior y se señalan si se triplican, son al menos 5 y representan al menos el 10 % de los cierres.

Si hay 10 o más cierres en menos de 5 minutos, se muestra la mayor concentración. El detalle cruza los PRs de esa ventana con las referencias del lote integrado con más commits. La pista de CI o CODEOWNERS revisa los primeros cinco archivos de cada merge con token. Comprueba los enlaces antes de atribuir una causa.

</details>

<details>
<summary><strong>¿Cómo se calcula la nota?</strong></summary>

| Pilar | Peso | Qué mide |
| --- | ---: | --- |
| Absorción | 35 % | Cierres frente a entradas en 30 días. |
| Carga de PRs | 25 % | PRs abiertos por cada 1.000 estrellas. |
| Carga de issues | 15 % | Issues abiertos por cada 1.000 estrellas. |
| Equilibrio | 15 % | Proporción entre PRs e issues abiertos. |
| Frescura | 10 % | Parte de la cola con actividad en 60 días. |

Las densidades usan una base mínima de 100 estrellas. La nota es verde desde 70, ámbar de 40 a 69 y roja por debajo de 40. Dos alertas tienen prioridad.

- **Cuello de botella en revisión / CI** si hay más de 50 PRs y más de 1,2 PRs por issue.
- **Estancado / Deuda acumulada** si más del 60 % de la cola lleva al menos 60 días sin actividad y la absorción es inferior al 40 %.

Sin cola abierta ni entradas ni cierres en 30 días, el diagnóstico es **Estable / Sin actividad reciente**.

</details>

<details>
<summary><strong>Historial de cambios</strong></summary>

**¿Qué ha cambiado?** compara las dos últimas mediciones completas de este navegador. Pulsa **Actualizar** en un informe real o repite el análisis tras 15 minutos. Las lecturas de caché, los errores, las muestras parciales, las simulaciones y las demos quedan fuera.

Para comparar un bot, repite el mismo alcance, selección de repos y rango con la misma fuente y cobertura. Las fechas personalizadas deben coincidir exactamente. Vuelve a mostrar todos los repos.

**Guía → Historial de cambios → Borrar historial de cambios** pide confirmación y conserva listas, token y caché.

</details>

<details>
<summary><strong>Token y cuota de GitHub</strong></summary>

Pulsa **API** para consultar la cuota. El token es opcional, amplía el historial disponible y habilita funciones como el saneamiento en vivo. RepoPulse lo guarda en el navegador y lo envía a GitHub al hacer consultas. Puedes retirarlo desde **Token activo → Eliminar token**.

</details>

---

Para usar la aplicación en local, ejecuta `npm install` y `npm run dev`. Abre [RepoPulse en local](http://localhost:5173).
