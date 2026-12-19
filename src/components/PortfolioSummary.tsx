import { tr, translateLabel } from '../i18n';
import { ArrowUpRight, CircleAlert, GitPullRequest, Trophy } from 'lucide-react';
import type { RepoAnalysis } from '../types/github';
import { formatCompactNumber } from '../utils/format';
import { getScoreTone } from '../utils/healthScore';
import { ScoreDial } from './ScoreDial';

interface PortfolioSummaryProps {
  summary: {
    count: number;
    avgScore: number;
    best: RepoAnalysis;
    worst: RepoAnalysis;
    totalPrs: number;
  };
  onOpen: (repo: RepoAnalysis) => void;
}

export function PortfolioSummary({ summary, onOpen }: PortfolioSummaryProps) {
  const { count, avgScore, best, worst, totalPrs } = summary;
  const highlights = [
    [tr('Más saludable'), Trophy, best],
    [tr('Requiere atención'), CircleAlert, worst],
  ] as const;
  return (
    <section className="rp-summary" aria-label={tr('Resumen de repositorios')}>
      <div className="rp-avg">
        <ScoreDial score={avgScore} />
        <div className="rp-avg-label">
          <strong>{tr('Salud media')}</strong>
          <span>{count} {tr('repositorios')}</span>
        </div>
      </div>
      {highlights.map(([label, Icon, item]) => {
        const health = item.health!;
        const color =
          health.diagnosis.severity === 'danger' ? 'rose' : getScoreTone(health.globalScore);
        return (
          <button
            type="button"
            className="rp-highlight"
            data-tone={color}
            key={label}
            title={item.fullName + ' · ' + translateLabel(health.diagnosis.label)}
            onClick={() => onOpen(item)}
          >
            <span className="rp-caption">
              <Icon size={16} /> {label}
              <ArrowUpRight className="ml-auto hidden sm:block" size={15} />
            </span>
            <strong className="truncate">{item.metadata?.name ?? item.fullName}</strong>
            <span className="flex items-center gap-2 text-xs">
              <span className="font-mono font-semibold">{health.globalScore}/100</span>
              <span className="truncate text-zinc-400">{translateLabel(health.diagnosis.label)}</span>
            </span>
          </button>
        );
      })}
      <div className="rp-prs">
        <div className="rp-caption">
          <GitPullRequest size={16} /> {tr('PRs abiertos')}
        </div>
        <strong className="font-mono" title={String(totalPrs)}>
          {formatCompactNumber(totalPrs)}
        </strong>
        <span>{tr('En')} {count} {tr('repositorios')}</span>
      </div>
    </section>
  );
}
