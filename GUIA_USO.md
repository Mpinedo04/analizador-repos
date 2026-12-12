# Guía rápida de RepoPulse 2.1

Arranca la aplicación con `npm install` y `npm run dev`. Abre [RepoPulse en local](http://localhost:5173).

Para empezar sin consumir cuota de GitHub, pulsa **Ver radiografía de ejemplo**. La demo simula una semana de cambios en `storytold/craft-anything`. Abre **¿Qué ha cambiado?** para ver por qué la nota cae de 66 a 58. Prueba **Simular mejora** y comprueba qué sucede si el equipo cierra tantas tareas como recibe.

## Las cuatro secciones

La navegación aparece arriba en escritorio y abajo en móvil. Cada sección recuerda su posición y sus controles mientras la página siga abierta. Al obtener resultados, el formulario se pliega. Puedes volver a abrirlo desde la cabecera de la sección.

### Radiografía

Pega una URL de GitHub o escribe `propietario/repositorio` y pulsa **Analizar**. Los accesos de **Consultar en GitHub** usan datos reales. También puedes abrir un repositorio mediante `?repo=propietario/repositorio`.

- **Resumen** reúne la nota, el diagnóstico, el cambio desde la medición anterior y el principal freno. **Simular mejora** indica la ganancia estimada.
- **Pilares** muestra el peso de cada métrica y permite consultar las fórmulas.
- **Evolución** reconstruye la salud, las métricas y el flujo de entradas y salidas con datos de GitHub. Puedes elegir desde 24 horas hasta toda la vida del proyecto. Comprueba los avisos de cobertura si hay una muestra limitada.
- **Simulador** permite cambiar PRs, issues, absorción y cola estancada. Pulsa **Restablecer valores reales** para deshacer la simulación.

### Usuario / Org

Busca un perfil o pulsa **Probar perfil demo (storytold)**. Elige repositorios y analízalos juntos. El selector se pliega para dejar espacio al resumen y al **Radar de Atención del Equipo**.

Pulsa un proyecto en **¿Qué ha cambiado?** para ver su radiografía. **Volver al Radar** o **Escape** recuperan tu posición y los filtros. Con dos o más proyectos en el análisis puedes ver la matriz de salud y atención, el flujo semanal y los desarrolladores compartidos. Usa **Aislar** para centrarte en un proyecto y **↗** para abrirlo.

### Comparador

Añade repositorios, escanea una organización o abre una lista guardada. **Cara a cara** centra la gráfica en dos proyectos y **Ver todos** recupera el conjunto. Pulsa una barra para abrir la radiografía.

Ordena la tabla por **Evolución** para localizar subidas o caídas. El guion indica que falta una comparación. **Columnas adicionales** permite elegir las métricas visibles y el nombre de cada repositorio despliega el detalle. En móvil, cada fila se presenta como una ficha con un selector de orden común.

### Monitor Bot

Introduce un bot, una aplicación o un usuario y elige una organización, un repositorio o todo GitHub. En una organización puedes seleccionar hasta 12 repositorios. Elige una ventana móvil o **Personalizado** para fijar fechas y horas. **Probar Demo AutoCraft** permite explorar el informe sin conexión.

- **Actividad directa del bot** incluye sus acciones, los lotes de integración y los PRs en curso.
- **Saneamiento del Backlog** mide la cola de todo el proyecto, con trabajo del equipo y del bot. Excluye los lotes según el patrón configurado. Puedes ajustar los **Hitos** y ver el flujo o la cola acumulada. En vivo, esta vista requiere un token.
- **Mapa animado de ruta**, **Actividad en el tiempo** y **Registro de trabajo** permiten explorar los movimientos y eventos del bot. El filtro por repositorios se comparte entre las vistas.

## ¿Qué ha cambiado?

El navegador guarda las **dos últimas mediciones completas** por repositorio y por consulta comparable del bot. La primera sirve de referencia. Para obtener la segunda puedes usar **Actualizar** en un informe real o repetir la consulta cuando caduque la caché de 15 minutos. La comparación se calcula localmente y no requiere consultas adicionales.

- Las lecturas de caché, los errores, las muestras parciales, las simulaciones y las demos quedan fuera del historial. Las demos llevan su propia referencia ficticia.
- La radiografía desglosa las diferencias entre ambas fechas. Las aportaciones de los pilares son aproximadas por el redondeo de la nota.
- El Monitor compara PRs creados y fusionados cuando coinciden el bot, el alcance, los repositorios, la fuente, la cobertura y el rango. Una ventana móvil se compara con otra del mismo tipo. Las fechas personalizadas deben coincidir exactamente. Restaura todos los repositorios para ver los cambios del bot.
- Las mediciones se guardan en el almacenamiento local de ese navegador. **Guía → Usar → Borrar historial de cambios** elimina las mediciones tras confirmar y conserva las listas, el token y la caché. Si el almacenamiento está bloqueado o lleno, es posible que no se guarden los cambios.

## Cómo interpretar la nota

| Pilar | Peso | Qué mide |
| --- | ---: | --- |
| Absorción | 35 % | Cierres frente a entradas de los últimos 30 días. El pilar alcanza el máximo al 100 %. |
| Carga de PRs | 25 % | PRs abiertos por cada 1.000 estrellas. |
| Carga de issues | 15 % | Issues abiertos por cada 1.000 estrellas, excluyendo PRs. |
| Equilibrio | 15 % | Relación entre PRs e issues abiertos. El valor óptimo es de 0,5 o menos. |
| Frescura | 10 % | Porcentaje de la cola que mantiene actividad en los últimos 60 días. |

Las densidades usan una base mínima de 100 estrellas. Los cierres incluyen issues cerrados y PRs tanto fusionados como descartados. Los PRs fusionados cuentan el código aceptado.

La nota es verde a partir de 70, ámbar entre 40 y 69, y roja por debajo de 40. Dos alertas tienen prioridad en el diagnóstico aunque la nota sea mayor.

- **Cuello de botella en revisión / CI** cuando hay más de 50 PRs abiertos y la proporción PR/issue supera 1,2.
- **Estancado / Deuda acumulada** cuando más del 60 % de la cola lleva al menos 60 días sin actividad y la absorción es inferior al 40 %.

Un repositorio sin cola abierta, entradas ni cierres recientes figura como **Estable / Sin actividad reciente**.

## GitHub y cuota

El botón **API** consulta la cuota. Las respuestas de GitHub también actualizan el indicador. Con **GitHub Token** puedes guardar o eliminar el token en este navegador. El token permite usar GraphQL en las vistas compatibles. La aplicación puede recurrir a REST y mostrar avisos si faltan datos.
