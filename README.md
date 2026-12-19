# RepoPulse

RepoPulse starts in English. Use **EN / ES** in the header to switch between English and Spanish. Your browser remembers the choice.

La interfaz se abre en inglés. Selecciona **EN → Español** en la cabecera para seguir esta guía en español.

> **Analiza la salud real de repositorios públicos de GitHub**, separando el hype (estrellas) de la carga técnica real, el ritmo de absorción, el envejecimiento de la cola y los cuellos de botella en revisión/CI.

Aplicación 100% cliente construida con **React + TypeScript + Vite + Tailwind CSS + Recharts + Lucide Icons**, sin necesidad de backend.

---

## Funcionalidades principales

### 1. Radiografía de repositorio
- **Búsqueda flexible:** acepta tanto `owner/repo` como URLs completas de GitHub, con tarjetas de acceso rápido (presets) y carga progresiva con *skeletons*.
- **Veredicto automático (0–100):** anillo de puntuación, badge de diagnóstico en lenguaje natural, estrellas, última release y último push.
- **Datos reales separados (sin sesgo de `open_issues_count`):** usa la API de búsqueda de GitHub (`/search/issues?per_page=1`) para separar estrictamente **issues abiertos reales** de **Pull Requests abiertos**.
- **Diagnóstico accionable en 3 segundos:** detecta automáticamente tu mayor fortaleza, el mayor cuello de botella (cuántos puntos resta y cuánto ganaría) con salto en 1 clic al simulador *What-If*, botones **Añadir al comparador** y **Copiar resumen**, historial de **Recientes** y sincronización con URL (`?repo=owner/repo`).
- **Desglose de 5 pilares + 4 KPIs con tooltips `?`:** aportación exacta en puntos de cada pilar (`+X/35 pts`), etiquetas de estado en lenguaje humano y fórmulas desplegables.
- **Flujo 30d, Cola estancada (+60d) y Bus Factor:** gráfica de barras de entradas vs. salidas, detección de tickets sin actividad y concentración de los últimos 50 commits (alerta si 1–2 personas concentran `>70%`).
- **Evolución** reúne Salud, Métricas brutas, Flujo por tramo y Eventos de PRs. Esta última vista permite investigar días con muchos cierres y separar los lotes de integración.
- **Simulador *What-If*:** 4 sliders (PRs, issues, absorción y cola `+60d`), 3 escenarios rápidos en 1 clic y comparativa antes → después de los 5 pilares.
- **Guía rápida** con tres pasos para cada sección, preguntas desplegables y accesos a la nota, los eventos de PRs, el historial y el token.

### 2. Comparador y Escáner de Organización
- **Comparativa multi-repo o por organización:** añade repositorios manualmente o escribe el nombre de una organización/usuario para analizar sus 10–12 repos más activos, con **barra de resumen ejecutivo** (salud media, más saludable, mayor atención requerida y PRs combinados).
- **Gráfico horizontal interactivo:** alterna y ordena de mayor a menor por *Índice de Salud*, *PRs abiertos*, *Issues abiertos*, *PRs/1k★*, *Presión ponderada* o *Estrellas*.
- **Tabla comparativa ordenable** con salto directo a la radiografía individual.
- **Listas de seguimiento** guardadas en `localStorage`.

### 3. Tamaño repos en 2D y 3D
- **Tamaño** compara hasta doce repos por líneas, líneas sin vacías o bytes.
- **Calor · 30 d** colorea las rutas por commits recientes y ordena los archivos según su tamaño y actividad. Puedes ampliar una muestra parcial.
- **Evolución** reproduce una selección de versiones reales de cada repo en una línea temporal común. La escala de bytes se mantiene fija y el anillo de cada carpeta muestra cómo varía su composición por lenguaje.
- **Demo de Storytold** con cinco repos y una evolución simulada, disponible sin conexión.
- **Motor GPU en 2D y 3D:** tanto el 2D (WebGL con cámara ortográfica y shaders SDF en 5 lotes) como el 3D dibujan miles de carpetas, anillos y archivos en GPU, conservando Canvas 2D optimizado como respaldo automático cuando WebGL no está disponible.

### 4. Gestión de límites de GitHub API
- **GitHub Token opcional (solo lectura):** modal discreto en la cabecera (guardado únicamente en `localStorage`) con enlace directo a **Classic Token sin scopes** para pasar de `60 req/h` a `5.000 req/h` y activar GraphQL (100% cobertura histórica).
- **Caché local de 15 minutos** por repositorio y por rango temporal, cola con *throttling* para `/search/issues` y fallback automático vía Core API ante `HTTP 422`.
- **Fallback a datos demo** ante errores `403/429` o para explorar sin consumir cuota.

---

## Modelo matemático (0–100)

Para evitar distorsiones en repos pequeños se usa `baseEstrellas = Math.max(estrellas, 100)`:

| Pilar | Fórmula | Peso |
| :--- | :--- | :---: |
| **Absorción (30d)** | `Math.min(100, (cerrados30d / Math.max(creados30d, 1)) * 100)` | **35%** |
| **Carga de PRs** | `100 / (1 + densidadPRs1k / 40)` | **25%** |
| **Carga de Issues** | `100 / (1 + densidadIssues1k / 80)` | **15%** |
| **Equilibrio PR/Issue** | `100 / (1 + Math.max(0, ratioPRIssue - 0.5))` | **15%** |
| **Frescura (+60d)** | `Math.max(0, 100 - porcentajeEstancado)` | **10%** |

Consulta [GUIA_USO.md](./GUIA_USO.md) para la tabla completa de umbrales y diagnósticos.

---

## Instalación y uso

### Requisitos
- Node.js 18+ y npm

### Ejecutar en desarrollo
```bash
git clone https://github.com/Mpinedo04/analizador-repos.git
cd analizador-repos
npm install
npm run dev
```

### Scripts disponibles
```bash
npm run dev     # Servidor de desarrollo con Vite
npm run build   # Comprobación TypeScript + build de producción
npm run preview # Previsualización del build generado
npm test        # Ejecuta los tests unitarios (Vitest)
```

---

## Estructura del proyecto

```text
src/
├── components/
│   ├── Header.tsx
│   ├── GuideSidebar.tsx
│   ├── TokenModal.tsx
│   ├── RateLimitBanner.tsx
│   ├── Tooltip.tsx
│   ├── radiography/
│   │   ├── RadiographyView.tsx
│   │   ├── VerdictHeader.tsx
│   │   ├── KpiGrid.tsx
│   │   ├── PillarsBreakdown.tsx
│   │   ├── FlowAndRiskPanel.tsx
│   │   ├── HealthHistoryChart.tsx
│   │   └── WhatIfSimulator.tsx
│   └── comparator/
│       ├── ComparatorView.tsx
│       ├── WatchlistBar.tsx
│       ├── ComparisonChart.tsx
│       └── ComparisonTable.tsx
├── data/
│   └── demoData.ts
├── services/
│   ├── githubApi.ts
│   └── storage.ts
├── types/
│   └── github.ts
└── utils/
    ├── format.ts
    ├── healthScore.ts
    ├── healthScore.test.ts
    ├── historyBuilder.ts
    └── historyBuilder.test.ts
```
