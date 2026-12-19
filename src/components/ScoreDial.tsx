import { tr } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { getScoreTone } from '../utils/healthScore';

export function ScoreDial({ score, loading = false }: { score: number; loading?: boolean }) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const tone = getScoreTone(clamped);
  const color = { emerald: '#49e2af', amber: '#ffbf56', rose: '#ff728c' }[tone];

  const [displayScore, setDisplayScore] = useState(() => (loading ? 0 : clamped));
  const [arcScore, setArcScore] = useState(() => (loading ? 0 : 0));
  const prevScoreRef = useRef<number>(loading ? 0 : 0);

  useEffect(() => {
    if (loading) {
      prevScoreRef.current = 0;
      setDisplayScore(0);
      setArcScore(0);
      return;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      prevScoreRef.current = clamped;
      setDisplayScore(clamped);
      setArcScore(clamped);
      return;
    }

    const startVal = prevScoreRef.current;
    // Defer arc target by 1 frame so initial mount transitions cleanly from 0 -> score
    let rafArc = requestAnimationFrame(() => setArcScore(clamped));
    let rafNum = 0;
    const duration = Math.abs(clamped - startVal) > 35 ? 420 : 280;
    const startTs = performance.now();

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTs) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = Math.round(startVal + (clamped - startVal) * eased);
      setDisplayScore(current);
      if (t < 1) {
        rafNum = requestAnimationFrame(tick);
      } else {
        prevScoreRef.current = clamped;
      }
    };
    rafNum = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafArc);
      cancelAnimationFrame(rafNum);
      prevScoreRef.current = clamped;
    };
  }, [clamped, loading]);

  return (
    <div
      className="rp-dial"
      style={{ color, transition: 'color 300ms ease' }}
      role="img"
      aria-label={loading ? tr('Calculando salud') : tr('Índice de salud de {0} sobre 100', clamped)}
    >
      <svg viewBox="0 0 124 124" fill="none" aria-hidden="true">
        <circle
          cx="62"
          cy="62"
          r="59"
          stroke="currentColor"
          opacity=".42"
          pathLength="100"
          strokeDasharray=".22 1.78"
          strokeWidth="4"
        />
        <g transform="rotate(-90 62 62)" strokeWidth="7">
          <circle cx="62" cy="62" r="49" stroke="#31313d" />
          {!loading && clamped > 0 && (
            <circle
              cx="62"
              cy="62"
              r="49"
              pathLength="100"
              stroke="currentColor"
              strokeDasharray="100"
              strokeLinecap="round"
              strokeDashoffset={100 - arcScore}
              style={{
                transition:
                  'stroke-dashoffset 440ms cubic-bezier(0.22, 1, 0.36, 1), stroke 300ms ease',
              }}
            />
          )}
        </g>
      </svg>
      <div>
        <strong className="tabular-nums">{loading ? '…' : displayScore}</strong>
        <span>/ 100</span>
      </div>
    </div>
  );
}
