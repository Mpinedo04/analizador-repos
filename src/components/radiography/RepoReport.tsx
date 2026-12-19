import { tr } from '../../i18n';
import { useEffect, useRef, useState } from 'react';
import { ChartNoAxesCombined, Columns3, LayoutDashboard, SlidersHorizontal } from 'lucide-react';
import { useSlidingIndicator } from '../../hooks/useSlidingIndicator';
import { usePanelVisible } from '../ModePanel';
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
  onOpenShareCard?: (analysis: RepoAnalysis) => void;
}

export function RepoReport({
  analysis,
  hasToken,
  isInComparator,
  onAddToComparator,
  onRefresh,
  onOpenTokenModal,
  onOpenShareCard,
}: RepoReportProps) {
  const [expanded, setExpanded] = useState(false);
  const [preset, setPreset] = useState<WhatIfPresetRequest | null>(null);
  const summary = useRef<HTMLDivElement>(null);
  const pillars = useRef<HTMLDivElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const simulator = useRef<HTMLDivElement>(null);
  const { metadata, health, metrics, loadingPhase } = analysis;
  const loading = loadingPhase === 'metrics';
  const complete = loadingPhase === 'complete';
  const visible = usePanelVisible();
  const nav = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  const sectionSlider = useSlidingIndicator<HTMLElement>(complete ? active : null, [complete, visible]);

  useEffect(() => {
    if (!visible || !complete) return;
    const update = () => {
      const threshold = (nav.current?.getBoundingClientRect().bottom ?? 0) + 32;
      const atEnd =
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const reached = (ref: typeof summary) =>
        (ref.current?.getBoundingClientRect().top ?? Infinity) <= threshold;
      setActive(
        reached(simulator) || (atEnd && expanded)
          ? 3
          : reached(timeline) || atEnd
            ? 2
            : reached(pillars)
              ? 1
              : 0
      );
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [visible, complete, expanded]);

  if (!metadata) return null;
  const sections = [
    [tr('Resumen'), summary, LayoutDashboard],
    [tr('Pilares'), pillars, Columns3],
    [tr('Evolución'), timeline, ChartNoAxesCombined],
    [tr('Simulador'), simulator, SlidersHorizontal],
  ] as const;

  return (
    <div key={complete ? `${analysis.fullName}:ready` : analysis.fullName} className={`space-y-4 ${complete ? 'rp-stagger' : ''}`}>
      {complete && (
        <nav
          ref={(el) => {
            (nav as React.MutableRefObject<HTMLElement | null>).current = el;
            (sectionSlider.containerRef as React.MutableRefObject<HTMLElement | null>).current = el;
          }}
          data-has-slider={sectionSlider.ready ? 'true' : 'false'}
          className="rp-section-nav sticky z-20"
          aria-label={tr('Secciones de la radiografía')}
        >
          <span aria-hidden="true" className="rp-slide-pill" style={sectionSlider.indicatorStyle} />
          {sections.map(([label, ref, Icon], index) => (
            <button
              type="button"
              key={label}
              data-slide-key={index}
              className="relative z-10"
              aria-current={index === active ? 'location' : undefined}
              onClick={() => {
                if (ref === simulator) flushSync(() => setExpanded(true));
                ref.current?.focus({ preventScroll: true });
                ref.current?.scrollIntoView({ block: 'start' });
              }}
            >
              <Icon size={16} />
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
          onOpenShareCard={onOpenShareCard ? () => onOpenShareCard(analysis) : undefined}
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
