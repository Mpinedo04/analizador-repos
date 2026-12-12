import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { RepoAnalysis, WhatIfPresetRequest } from '../../types/github';
import { RepoChanges } from '../Changes';
import { ActionableInsights } from './ActionableInsights';
import { FlowAndRiskPanel } from './FlowAndRiskPanel';
import { HealthHistoryChart } from './HealthHistoryChart';
import { KpiGrid } from './KpiGrid';
import { PillarsBreakdown } from './PillarsBreakdown';
import { VerdictHeader } from './VerdictHeader';
import { WhatIfSimulator } from './WhatIfSimulator';

interface RepoReportProps {
  analysis: RepoAnalysis;
  hasToken: boolean;
  isInComparator: boolean;
  onAddToComparator: (item: RepoAnalysis) => void;
  onRefresh: () => void;
  onOpenTokenModal: () => void;
}

export function RepoReport({
  analysis,
  hasToken,
  isInComparator,
  onAddToComparator,
  onRefresh,
  onOpenTokenModal,
}: RepoReportProps) {
  const [expanded, setExpanded] = useState(false);
  const [preset, setPreset] = useState<WhatIfPresetRequest | null>(null);
  const summary = useRef<HTMLDivElement>(null);
  const pillars = useRef<HTMLDivElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const simulator = useRef<HTMLDivElement>(null);
  const { metadata, health, metrics, loadingPhase } = analysis;
  if (!metadata) return null;
  const loading = loadingPhase === 'metrics';
  const complete = loadingPhase === 'complete';
  const sections = [
    ['Resumen', summary],
    ['Pilares', pillars],
    ['Evolución', timeline],
    ['Simulador', simulator],
  ] as const;

  return (
    <div className="space-y-4">
      {complete && (
        <nav
          className="sticky top-[57px] z-20 flex items-center justify-between border-b border-zinc-800 bg-[#09090b] py-2 sm:top-[104px] sm:justify-start sm:gap-3 lg:top-[64px]"
          aria-label="Secciones de la radiografía"
        >
          {sections.map(([label, ref]) => (
            <button
              type="button"
              key={label}
              className="rounded-lg px-1 py-1.5 text-xs font-medium text-zinc-300 hover:bg-indigo-400/10 hover:text-indigo-200 sm:px-3 sm:text-sm"
              onClick={() => {
                if (ref === simulator) flushSync(() => setExpanded(true));
                ref.current?.focus({ preventScroll: true });
                ref.current?.scrollIntoView({ block: 'start' });
              }}
            >
              {label}
            </button>
          ))}
        </nav>
      )}
      <div ref={summary} tabIndex={-1} className="scroll-mt-14 space-y-3">
        <VerdictHeader
          analysis={analysis}
          isInComparator={isInComparator}
          onRefresh={onRefresh}
          onAddToComparator={onAddToComparator}
        />
        {complete && metrics && health && (
          <>
            <RepoChanges item={analysis} />
            <ActionableInsights
              metadata={metadata}
              metrics={metrics}
              health={health}
              onSimulatePreset={(request) => {
                setPreset(request);
                setExpanded(true);
              }}
            />
          </>
        )}
      </div>
      <KpiGrid metrics={metrics} health={health} loading={loading} />
      <div ref={pillars} tabIndex={-1} className="scroll-mt-14 space-y-4">
        <PillarsBreakdown health={health} metadata={metadata} loading={loading} />
        <FlowAndRiskPanel metrics={metrics} health={health} loading={loading} />
      </div>
      {complete && metrics && (
        <>
          <div ref={timeline} tabIndex={-1} className="scroll-mt-14">
            <HealthHistoryChart
              metadata={metadata}
              metrics={metrics}
              isDemo={analysis.isDemo}
              hasToken={hasToken}
              cachedAt={analysis.cachedAt}
              onOpenTokenModal={onOpenTokenModal}
            />
          </div>
          <div ref={simulator} tabIndex={-1} className="scroll-mt-14">
            <WhatIfSimulator
              metadata={metadata}
              metrics={metrics}
              health={health}
              externalPreset={preset}
              expanded={expanded}
              onToggle={() => setExpanded(!expanded)}
            />
          </div>
        </>
      )}
    </div>
  );
}
