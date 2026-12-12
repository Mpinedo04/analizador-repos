import {
  BarChart3,
  Calendar,
  Check,
  Clock,
  Copy,
  Database,
  ExternalLink,
  GitFork,
  RefreshCw,
  Sparkles,
  Star,
  Tag,
} from 'lucide-react';
import { useState } from 'react';
import type { RepoAnalysis } from '../../types/github';
import { formatCompactNumber, formatRelativeDate } from '../../utils/format';
import { getScoreTone } from '../../utils/healthScore';

interface VerdictHeaderProps {
  analysis: RepoAnalysis;
  isInComparator: boolean;
  onRefresh: () => void;
  onAddToComparator: (analysis: RepoAnalysis) => void;
}

export function VerdictHeader({
  analysis,
  isInComparator,
  onRefresh,
  onAddToComparator,
}: VerdictHeaderProps) {
  const { metadata, health, metrics, loadingPhase, fromCache, isDemo } = analysis;
  const isMetricsLoading = loadingPhase === 'metrics';
  const [copied, setCopied] = useState(false);

  const score = health?.globalScore ?? 0;
  const tone = health ? getScoreTone(score) : 'amber';

  const strokeColor =
    tone === 'emerald' ? '#10b981' : tone === 'amber' ? '#f59e0b' : '#f43f5e';

  const glowClass =
    tone === 'emerald'
      ? 'shadow-glow-emerald'
      : tone === 'amber'
        ? 'shadow-glow-amber'
        : 'shadow-glow-rose';

  const badgeStyle =
    health?.diagnosis.severity === 'healthy'
      ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
      : health?.diagnosis.severity === 'warning'
        ? 'border-amber-500/30 bg-amber-500/15 text-amber-300'
        : 'border-rose-500/30 bg-rose-500/15 text-rose-300';

  const size = 124;
  const strokeWidth = 9;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (score / 100) * circumference;

  if (!metadata) return null;

  const handleCopySummary = async () => {
    if (!health || !metrics) return;
    const summary = [
      `RepoPulse — ${metadata.fullName} (${health.globalScore}/100)`,
      `Diagnóstico: ${health.diagnosis.label} — ${health.diagnosis.description}`,
      `Estrellas: ${metadata.stars} | PRs abiertos: ${metrics.openPrs} | Issues abiertos: ${metrics.openIssues}`,
      `Absorción 30d: ${Math.round(health.derived.absorptionRate30d)}% (${metrics.closed30d} cerrados / ${metrics.created30d} nuevos) | Ratio PR/Issue: ${health.derived.prIssueRatio.toFixed(2)}x | Estancados +60d: ${Math.round(health.derived.stalePercentage)}%`,
      metadata.htmlUrl,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <section className="rounded-2xl border border-zinc-800/90 bg-[#111114] p-5 sm:p-6">
      <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        {/* Left: Repo Info + Diagnosis */}
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex min-h-[76px] items-center gap-3 pr-20 md:min-h-0 md:pr-0">
            <img
              src={metadata.avatarUrl}
              alt={metadata.owner}
              className="hidden h-11 w-11 shrink-0 sm:block rounded-xl border border-zinc-800 bg-zinc-900 object-cover"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={metadata.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 break-all text-base sm:text-lg font-semibold tracking-tight text-zinc-100 hover:text-indigo-300"
                >
                  <span className="font-normal text-zinc-400">{metadata.owner}/</span>
                  <span>{metadata.name}</span>
                  <ExternalLink className="h-3.5 w-3.5 text-zinc-500" />
                </a>

                {metadata.archived && (
                  <span className="rounded-full border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-300">
                    Archivado
                  </span>
                )}

                {isDemo && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                    <Sparkles className="h-3 w-3" />
                    Datos demo
                  </span>
                )}

                {fromCache && !isDemo && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-zinc-700/80 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-400">
                    <Database className="h-3 w-3" />
                    Caché 15m
                  </span>
                )}
              </div>

              {metadata.description && (
                <p className="mt-1 line-clamp-2 text-sm text-zinc-400">
                  {metadata.description}
                </p>
              )}
            </div>
          </div>

          {/* Diagnosis Block */}
          {isMetricsLoading ? (
            <div className="space-y-2 rounded-xl border border-zinc-800/70 bg-zinc-900/40 p-3.5">
              <div className="h-5 w-48 animate-pulse rounded bg-zinc-800" />
              <div className="h-4 w-3/4 animate-pulse rounded bg-zinc-800/70" />
            </div>
          ) : health ? (
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badgeStyle}`}
                >
                  {health.diagnosis.label}
                </span>
                <span className="text-xs text-zinc-500">Diagnóstico automático</span>
              </div>
              <p className="mt-1.5 text-sm text-zinc-200">{health.diagnosis.description}</p>
              {health.diagnosis.isStructuralOverride && (
                <p className="mt-1.5 text-[11px] text-rose-300/85">
                  Alerta estructural prioritaria: aunque el índice ponderado es{' '}
                  <span className="font-mono font-semibold">{score}/100</span>, esta señal prevalece
                  sobre la nota base por el riesgo directo en la cola.
                </p>
              )}
              {metadata.archived && (
                <p className="mt-1.5 text-[11px] text-zinc-400">
                  Repositorio archivado en solo lectura: las métricas de flujo de 30 días no
                  reflejan desarrollo activo.
                </p>
              )}
            </div>
          ) : null}

          {/* Metadata pills */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-zinc-400">
            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-zinc-200">
              <Star className="h-3.5 w-3.5 text-amber-400" />
              {formatCompactNumber(metadata.stars)} estrellas
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
              <GitFork className="h-3.5 w-3.5 text-zinc-500" />
              {formatCompactNumber(metadata.forks)} forks
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Tag className="h-3.5 w-3.5 text-zinc-500" />
              {isMetricsLoading ? (
                <span className="inline-block h-3.5 w-16 animate-pulse rounded bg-zinc-800" />
              ) : metadata.latestRelease ? (
                <a
                  href={metadata.latestRelease.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-zinc-200 hover:text-indigo-300"
                >
                  {metadata.latestRelease.tagName}{' '}
                  <span className="text-zinc-500">
                    ({formatRelativeDate(metadata.latestRelease.publishedAt)})
                  </span>
                </a>
              ) : (
                <span>Sin releases</span>
              )}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-zinc-500" />
              Push {formatRelativeDate(metadata.pushedAt)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-zinc-500" />
              Creado {formatRelativeDate(metadata.createdAt)}
            </span>
            {metadata.language && (
              <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300">
                {metadata.language}
              </span>
            )}
          </div>

          {/* Quick Action Buttons */}
          {health && !isMetricsLoading && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => onAddToComparator(analysis)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  isInComparator
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-indigo-500/40 hover:text-indigo-200'
                }`}
              >
                {isInComparator ? (
                  <>
                    <Check className="h-3 w-3" />
                    En comparador (abrir)
                  </>
                ) : (
                  <>
                    <BarChart3 className="h-3 w-3" />
                    Añadir al comparador
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleCopySummary}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Resumen copiado
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copiar resumen
                  </>
                )}
              </button>

              {!isDemo && <button
                type="button"
                onClick={onRefresh}
                disabled={isMetricsLoading}
                title="Actualizar datos desde GitHub ignorando la caché"
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${isMetricsLoading ? 'animate-spin' : ''}`} />
                Actualizar
              </button>}
            </div>
          )}
        </div>

        {/* Right: Circular Health Score Gauge */}
        <div className="absolute right-0 top-0 flex origin-top-right scale-[0.58] shrink-0 flex-col items-center justify-center md:static md:scale-100 md:border-l md:border-zinc-800/80 md:pl-7">
          <div
            className={`relative flex items-center justify-center rounded-full ${
              health ? glowClass : ''
            }`}
          >
            <svg width={size} height={size} className="-rotate-90">
              <circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke="#27272a"
                strokeWidth={strokeWidth}
              />
              {health && (
                <circle
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  className="transition-all duration-700 ease-out"
                />
              )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              {isMetricsLoading ? (
                <div className="h-8 w-12 animate-pulse rounded bg-zinc-800" />
              ) : (
                <>
                  <span className="font-mono text-3xl font-bold tracking-tight tabular-nums text-zinc-100">
                    {score}
                  </span>
                  <span className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                    / 100
                  </span>
                </>
              )}
            </div>
          </div>
          <span className="mt-2 hidden text-xs font-medium text-zinc-400 md:block">
            Índice de Salud
          </span>
        </div>
      </div>
    </section>
  );
}
