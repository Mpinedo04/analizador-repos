import { tr } from '../../i18n';
import type { ComparisonMetricKey, RepoAnalysis } from '../../types/github';
import { formatCompactNumber, formatDecimal } from '../../utils/format';
import { getScoreTone } from '../../utils/healthScore';

export interface MetricOption {
  key: ComparisonMetricKey;
  label: string;
  shortLabel: string;
  tooltip: string;
  format: (v: number) => string;
  formatAxis?: (v: number) => string;
  getValue: (item: RepoAnalysis) => number;
  getColor: (item: RepoAnalysis) => string;
}

function toneHex(tone: 'emerald' | 'amber' | 'rose'): string {
  return tone === 'emerald' ? '#10b981' : tone === 'amber' ? '#f59e0b' : '#f43f5e';
}

export const METRIC_OPTIONS: MetricOption[] = [
  {
    key: 'globalScore',
    get label() { return tr('Índice de Salud (0–100)'); },
    get shortLabel() { return tr('Salud'); },
    get tooltip() { return tr('Puntuación compuesta de 0 a 100 combinando los 5 pilares. Más alto es mejor.'); },
    format: (v) => `${Math.round(v)} / 100`,
    getValue: (i) => i.health?.globalScore ?? 0,
    getColor: (i) => toneHex(getScoreTone(i.health?.globalScore ?? 0)),
  },
  {
    key: 'absorptionRate30d',
    get label() { return tr('Absorción mensual (30d)'); },
    get shortLabel() { return tr('Absorción 30d'); },
    get tooltip() { return tr('Porcentaje de cierres frente a entradas en los últimos 30 días. Con entradas, el 100% mantiene la cola estable y más del 100% la reduce. ≥70% verde, 40–69% ámbar, <40% rojo.'); },
    format: (v) => `${Math.round(v)}%`,
    formatAxis: (v) => `${Math.round(v)}%`,
    getValue: (i) => i.health?.derived.absorptionRate30d ?? 0,
    getColor: (i) => toneHex(getScoreTone(Math.round(i.health?.pillars.scoreAbsorcion ?? 0))),
  },
  {
    key: 'openPrs',
    get label() { return tr('PRs abiertos'); },
    get shortLabel() { return tr('PRs abiertos'); },
    get tooltip() { return tr('Número absoluto de Pull Requests abiertos reales (separados de los issues).'); },
    format: (v) => `${formatCompactNumber(Math.round(v))} PRs`,
    getValue: (i) => i.metrics?.openPrs ?? 0,
    getColor: () => '#818cf8',
  },
  {
    key: 'openIssues',
    get label() { return tr('Issues abiertos'); },
    get shortLabel() { return tr('Issues abiertos'); },
    get tooltip() { return tr('Número absoluto de issues abiertos reales sin mezclar con Pull Requests.'); },
    format: (v) => `${formatCompactNumber(Math.round(v))} issues`,
    getValue: (i) => i.metrics?.openIssues ?? 0,
    getColor: () => '#38bdf8',
  },
  {
    key: 'prIssueRatio',
    get label() { return tr('Ratio PR / Issue'); },
    get shortLabel() { return tr('Ratio PR/Iss'); },
    get tooltip() { return tr('Relación entre PRs abiertos e issues abiertos. ≤0.5x óptimo, ≤0.93x verde; >1.2x con >50 PRs alerta de cuello de botella.'); },
    format: (v) => `${formatDecimal(v, 2)}x`,
    formatAxis: (v) => `${formatDecimal(v, 1)}x`,
    getValue: (i) => i.health?.derived.prIssueRatio ?? 0,
    getColor: (i) => {
      const ratio = i.health?.derived.prIssueRatio ?? 0;
      const openPrs = i.metrics?.openPrs ?? 0;
      if (ratio > 1.2 && openPrs > 50) return '#f43f5e';
      return toneHex(getScoreTone(Math.round(i.health?.pillars.scoreEquilibrio ?? 0)));
    },
  },
  {
    key: 'stalePercentage',
    get label() { return tr('Cola estancada (+60d)'); },
    get shortLabel() { return tr('Estancados +60d'); },
    get tooltip() { return tr('Porcentaje de la cola abierta sin actividad desde hace más de 60 días. ≤30% verde, 31–60% ámbar, >60% rojo.'); },
    format: (v) => `${Math.round(v)}%`,
    formatAxis: (v) => `${Math.round(v)}%`,
    getValue: (i) => i.health?.derived.stalePercentage ?? 0,
    getColor: (i) => toneHex(getScoreTone(Math.round(i.health?.pillars.scoreFrescura ?? 0))),
  },
  {
    key: 'prDensity1k',
    get label() { return tr('PRs / 1k estrellas'); },
    shortLabel: 'PRs / 1k★',
    get tooltip() { return tr('Densidad de PRs abiertos por cada 1.000 estrellas (base mínima 100★). ≤17 verde, 18–60 ámbar, >60 rojo.'); },
    format: (v) => `${formatDecimal(v, 1)} / 1k★`,
    getValue: (i) => i.health?.derived.prDensity1k ?? 0,
    getColor: (i) => toneHex(getScoreTone(Math.round(i.health?.pillars.scorePRs ?? 0))),
  },
  {
    key: 'weightedPressure1k',
    get label() { return tr('Presión ponderada'); },
    get shortLabel() { return tr('Presión pond.'); },
    get tooltip() { return tr('(PRs × 2 + Issues) por cada 1.000 estrellas. Pondera doble los PRs porque envejecen con conflictos de merge.'); },
    format: (v) => `${formatDecimal(v, 1)} pts/1k★`,
    getValue: (i) => i.health?.derived.weightedPressure1k ?? 0,
    getColor: (i) => {
      const v = i.health?.derived.weightedPressure1k ?? 0;
      return v <= 60 ? '#10b981' : v <= 150 ? '#f59e0b' : '#f43f5e';
    },
  },
  {
    key: 'stars',
    get label() { return tr('Estrellas'); },
    get shortLabel() { return tr('Estrellas'); },
    get tooltip() { return tr('Popularidad total en GitHub para contrastar hype frente a la salud real.'); },
    format: (v) => `${formatCompactNumber(v)} ★`,
    getValue: (i) => i.metadata?.stars ?? 0,
    getColor: () => '#fbbf24',
  },
];
