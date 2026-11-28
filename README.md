# RepoPulse

> **Analiza la salud real de repositorios públicos de GitHub**, separando el hype (estrellas) de la carga técnica real, el ritmo de absorción, el envejecimiento de la cola y los cuellos de botella en revisión/CI.

Aplicación 100% cliente construida con **React + TypeScript + Vite + Tailwind CSS + Recharts + Lucide Icons**, sin necesidad de backend.

---

## Funcionalidades principales

### 1. Radiografía de repositorio
- **Búsqueda flexible:** acepta tanto `owner/repo` como URLs completas de GitHub, con tarjetas de acceso rápido (presets) y carga progresiva con *skeletons*.
- **Veredicto automático (0–100):** anillo de puntuación, badge de diagnóstico en lenguaje natural, estrellas, última release y último push.
- **Datos reales separados (sin sesgo de `open_issues_count`):** usa la API de búsqueda de GitHub (`/search/issues?per_page=1`) para separar estrictamente **issues abiertos reales** de **Pull Requests abiertos**.
- **Desglose de 5 pilares + 4 KPIs con tooltips `?`:** PRs/1k★, Issues/1k★, Tasa de absorción (30d), Ratio PR/Issue y Presión ponderada.
- **Flujo 30d, Cola estancada (+60d) y Bus Factor:** gráfica de barras de entradas vs. salidas, detección de tickets sin actividad y concentración de los últimos 50 commits (alerta si 1–2 personas concentran `>70%`).
- **Evolución de la salud en el tiempo:** gráfica de líneas interactiva (`24h`, `3 días`, `1 semana`, `1 mes`, `Desde creación`) con encendido/apagado individual de cada pilar y vista alternativa de métricas brutas.
- **Simulador *What-If*:** desliza PRs abiertos, issues abiertos y tasa de absorción para proyectar cómo cambiaría la nota del repositorio.
- **Guía rápida lateral acoplada:** panel desplegable a la derecha para consultar cómo interpretar cada métrica mientras pruebas la app.

### 2. Comparador y Escáner de Organización
- **Comparativa multi-repo o por organización:** añade repositorios manualmente o escribe el nombre de una organización/usuario para analizar sus 10–12 repos más activos.
- **Gráfico horizontal interactivo:** alterna y ordena de mayor a menor por *Índice de Salud*, *PRs abiertos*, *Issues abiertos*, *PRs/1k★*, *Presión ponderada* o *Estrellas*.
- **Tabla comparativa ordenable** con salto directo a la radiografía individual.
- **Listas de seguimiento** guardadas en `localStorage`.

### 3. Gestión de límites de GitHub API
- **GitHub Token opcional (solo lectura):** modal discreto en la cabecera (guardado únicamente en `localStorage`) para pasar de `60 req/h` (10 búsquedas/min) a `5.000 req/h` (30 búsquedas/min).
- **Caché local de 15 minutos** por repositorio y cola con *throttling* para `/search/issues`.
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
