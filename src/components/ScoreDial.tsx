import { getScoreTone } from '../utils/healthScore';

export function ScoreDial({ score, loading = false }: { score: number; loading?: boolean }) {
  const tone = getScoreTone(score);
  const color = { emerald: '#49e2af', amber: '#ffbf56', rose: '#ff728c' }[tone];
  return (
    <div
      className="rp-dial"
      style={{ color }}
      role="img"
      aria-label={loading ? 'Calculando salud' : `Índice de salud de ${score} sobre 100`}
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
          {!loading && score > 0 && (
            <circle
              cx="62"
              cy="62"
              r="49"
              pathLength="100"
              stroke="currentColor"
              strokeDasharray="100"
              strokeLinecap="round"
              strokeDashoffset={100 - score}
            />
          )}
        </g>
      </svg>
      <div>
        <strong>{loading ? '…' : score}</strong>
        <span>/ 100</span>
      </div>
    </div>
  );
}
