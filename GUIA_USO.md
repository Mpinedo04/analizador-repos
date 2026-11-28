# Guía rápida de RepoPulse

Referencia práctica para usar la app e interpretar la salud real de un repositorio de GitHub más allá de sus estrellas.

---

## 1. Arrancar y elegir modo

```bash
npm install
npm run dev
```

- **Datos reales vs. Demo:** escribe `owner/repo` (o pega una URL de GitHub) y pulsa **Analizar**, o haz clic en un preset. Solo verás datos sintéticos si pulsas **Probar modo demo** / **Cargar org demo** (aparecerá la etiqueta `Datos demo`).
- **Modo Radiografía:** análisis profundo de un repositorio individual + **Simulador What-If** para ver cuánto subiría la nota si redujeran PRs/issues o aceleraran cierres.
- **Modo Comparador & Org:** añade varios repos o escribe una organización (ej. `storytold`) para escanear sus repos más activos, alternar métricas en el gráfico, ordenar la tabla y guardar **listas de seguimiento** en `localStorage`.

---

## 2. Cómo leer el Índice de Salud (0–100)

La nota combina **5 pilares** ponderados (verde `≥70`, ámbar `40–69`, rojo `<40`):

| Pilar | Peso | Qué mide | Buena señal | Mala señal |
| :--- | :---: | :--- | :--- | :--- |
| **Absorción (30d)** | **35%** | Cerrados ÷ creados en el último mes | `≥ 85%` (la cola no crece) | `< 50%` (entra más de lo que sale) |
| **Carga de PRs** | **25%** | PRs abiertos por cada 1k estrellas | `< 18` PRs/1k★ | `> 45` PRs/1k★ (código envejeciendo) |
| **Carga de Issues** | **15%** | Issues reales (sin PRs) por 1k estrellas | `< 35` issues/1k★ | `> 85` issues/1k★ |
| **Equilibrio PR/Issue** | **15%** | Relación entre PRs abiertos e issues abiertos | `≤ 0.5x` | `> 1.2x` (atasco en revisión/CI) |
| **Frescura de cola** | **10%** | % de tickets abiertos con actividad `< 60d` | `< 30%` estancados | `> 60%` sin respuesta en 2+ meses |

*(En repos pequeños con menos de 100 estrellas se usa un suelo de `100` para evitar distorsiones).*

---

## 3. Diagnósticos automáticos

| Etiqueta | Qué significa realmente |
| :--- | :--- |
| **Saludable y ágil** (`≥ 75`) | Ritmo de cierre sano y colas controladas. |
| **Activo pero congestionado** (`50–74`) | Hay mantenimiento, pero los tickets entran algo más rápido de lo que se cierran. |
| **Cuello de botella en revisión / CI** | Ratio PR/Issue `> 1.2` y más de `50` PRs abiertos: hay contribuciones bloqueadas esperando revisión o CI. |
| **Estancado / Deuda acumulada** | Más del `60%` de la cola lleva `+60d` sin tocarse y la absorción mensual es `< 40%`. |
| **Saturado** (`< 50`) | Presión alta de cola respecto a la capacidad actual del equipo. |

---

## 4. Otras métricas clave a vigilar

- **Presión ponderada:** `(PRs × 2 + Issues) / 1k★`. Los PRs pesan el doble porque el código pendiente genera conflictos de merge con el tiempo.
- **Entradas vs. Salidas (30d):** mira el **balance neto** (`-X` significa que están limpiando deuda; `+X` que la cola crece).
- **Bus Factor (últimos 50 commits):** si **1–2 personas concentran > 70%**, el proyecto depende casi por completo de un único mantenedor.

---

## 5. Cuota de GitHub y Token opcional

- **Sin token:** GitHub limita a `60 req/h` y **`10 búsquedas/min`** (cada repo consume ~5–6 búsquedas para separar issues y PRs reales). Ideal para radiografías sueltas.
- **Con GitHub Token (botón en la cabecera):** sube a `5.000 req/h` y `30 búsquedas/min`. Necesario si vas a escanear organizaciones completas. Solo requiere permisos de lectura pública y se guarda únicamente en el `localStorage` de tu navegador.
- **Caché de 15 min:** si vuelves a abrir un repo ya analizado, carga al instante sin gastar cuota (puedes forzar recarga con el botón **Actualizar**).
