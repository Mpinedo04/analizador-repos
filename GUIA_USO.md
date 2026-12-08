# Guía rápida de RepoPulse v2.0

Referencia corta y práctica para usar la app e interpretar la salud real de cualquier repositorio de GitHub.

---

## 1. Arrancar y flujo en 3 pasos

```bash
npm install
npm run dev
```

1. **Analiza:** pega una URL de GitHub o escribe `owner/repo` (los repos que mires quedan en **Recientes** y en `?repo=...`). Solo ves datos ficticios si pulsas **Demo**.
2. **Entiende en 3 segundos:** bajo el veredicto verás *Mayor fortaleza*, *Mayor freno de nota* (con botón directo **Probar mejora en What-If →**) y *Contexto clave*.
3. **Compara:** cambia a **Comparador & Org** para analizar varios repos o una organización entera, ver su **resumen ejecutivo** y guardar listas en `localStorage`.

---

## 2. Índice de Salud (0–100) y los 5 pilares

Semáforo: **verde `≥70`** · **ámbar `40–69`** · **rojo `<40`** *(base mínima `100★` en repos pequeños)*.

| Pilar | Peso | Bien | Mal |
| :--- | :---: | :---: | :---: |
| **Absorción (30d)** — cerrados ÷ creados | **35%** | `≥ 85%` | `< 50%` |
| **Carga de PRs** — PRs abiertos / 1k★ | **25%** | `< 18` | `> 45` |
| **Carga de Issues** — issues reales / 1k★ | **15%** | `< 35` | `> 85` |
| **Equilibrio PR/Issue** — ratio PR ÷ Issue | **15%** | `≤ 0.5x` | `> 1.2x` |
| **Frescura (+60d)** — tickets activos `<60d` | **10%** | `< 30% est.` | `> 60% est.` |

*(Pulsa **Ver fórmulas** dentro de la tarjeta de los 5 pilares para ver la aportación exacta en puntos de cada uno).*

---

## 3. Diagnósticos automáticos

| Etiqueta | Significado |
| :--- | :--- |
| **Saludable y ágil** (`≥ 75`) | Ritmo de cierre sano y colas controladas. |
| **Activo pero congestionado** (`50–74`) | Hay movimiento, pero entra algo más de lo que sale. |
| **Cuello de botella en revisión / CI** | Ratio PR/Issue `> 1.2x` y `> 50` PRs abiertos esperando revisión/CI. |
| **Estancado / Deuda acumulada** | `+60d > 60%` y absorción mensual `< 40%`. |
| **Saturado** (`< 50`) | Alta presión de cola respecto a la capacidad actual de cierre. |

---

## 4. Evolución temporal y GitHub Token (GraphQL 100%)

La gráfica temporal ofrece **5 rangos** (`24h`, `3d`, `1 semana`, `1 mes`, `Desde creación`) y **3 vistas** (*Salud 0–100*, *Métricas brutas* y *Flujo por tramo*):

- **Sin token (`60 req/h`, `10 search/min`):** usa una muestra reciente de eventos REST (ideal para repos pequeños/medianos; en repos masivos marca con una zona ámbar las fechas anteriores a la muestra).
- **Con Classic Token sin scopes (`5.000 req/h`, recomendado):** activa automáticamente **GitHub GraphQL**, obteniendo **100% de cobertura real** en todo el mes o desde la creación del repo (incluso en repos con +10.000 tickets/mes como `storytold/photocraft`) gastando solo **~2 puntos de 5.000/h**, cacheado **15 min** en `localStorage`.
- **¿Por qué una línea puede ir recta?**
  - **Equilibrio en 100:** buena señal — el ratio PR/Issue se mantuvo `≤ 0.5x`.
  - **Frescura en 100:** en repos con menos de 60 días es imposible tener deuda `+60d`.
