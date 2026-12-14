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
- **Evolución → Eventos de PRs** explica un salto de la cola. También está en la radiografía abierta desde un perfil. Para probarlo sin conexión usa **Probar modo demo** en Radiografía y selecciona el día de mayor cambio de PhotoCraft.
- **Simulador** permite cambiar PRs, issues, absorción y cola estancada. Pulsa **Restablecer valores reales** para deshacer la simulación.

#### Cómo investigar una caída de PRs

1. Elige 7 o 14 días. Con token, **Hasta** permite volver a una fecha anterior. Los días se calculan en UTC. Las barras separan entradas, merges y cierres sin merge. La línea azul usa el eje derecho y estima los abiertos al final de cada día. GitHub devuelve el último cierre de cada PR y las reaperturas pueden afectar a la reconstrucción.
2. Selecciona un día en la gráfica o usa las flechas. El balance es entradas menos todos los cierres, incluidos los merges. Los puntos blancos indican entradas que se reducen al menos a la mitad con una media previa de 5 o más, o entradas o cierres que al menos duplican la media con un mínimo de 10. Se usan los 7 días completos anteriores. El día actual no genera avisos por pocas entradas. También se marca un repunte sin merge cuando hay al menos 5, representan al menos el 10 % de los cierres y triplican la cifra del día anterior.
3. Prueba **Excluir lotes de integración** para omitir títulos como `Integration batch` o `integration-batch`. Los PRs individuales siguen contando. La autoría de un bot y la cuenta que efectuó el cierre son datos distintos.
4. Con token, **Investigar** consulta hasta 1.000 PRs cerrados ese día. Sin token se reutiliza el historial REST disponible. Los datos se guardan en la caché durante 15 minutos. El detalle indica qué proporción llevaba más de 14 días abierta y qué cuentas registraron más cierres. Los filtros de **Ver PRs y filtrar cierres** solo afectan al listado del día.
5. Si se concentran al menos 10 cierres en menos de 5 minutos, se muestra la ventana más concurrida. Si coincide con lotes integrados, se contrasta la descripción del de más commits con los PRs de esa ventana. Las referencias y los cambios de CI o CODEOWNERS son indicios. Comprueba el PR enlazado antes de atribuir una causa. La pista de CI solo revisa los primeros cinco archivos de cada merge con token.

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
