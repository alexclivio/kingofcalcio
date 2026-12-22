import { trophyTier } from '@footyprophet/shared';

/**
 * A leaderboard rank: a small cup with the number inside for ranks 1–3 (gold, silver,
 * bronze), a plain number centred in the same 30px box for everyone else.
 * Colours come from the --trophy-* tokens via the rank-badge--<tier> class.
 * Screen readers hear "Rank N" (sr-only text); the cup and digits are hidden from them.
 */
export function RankBadge({ rank }: { rank: number }) {
  const tier = trophyTier(rank);
  if (!tier) {
    return (
      <span className="rank-badge rank-badge--plain">
        <span aria-hidden="true">{rank}</span>
        <span className="sr-only">Rank {rank}</span>
      </span>
    );
  }
  return (
    <span className={`rank-badge rank-badge--${tier}`}>
      <span className="sr-only">Rank {rank}</span>
      <svg className="rank-badge__cup" width="30" height="30" viewBox="0 0 28 28" aria-hidden="true">
        {/* handles */}
        <path d="M7.5 6 H4.2 Q4 12 8.6 13.2 M20.5 6 H23.8 Q24 12 19.4 13.2"
          fill="none" stroke="var(--cup-outline)" strokeWidth="1.6" strokeLinecap="round" />
        {/* bowl */}
        <path d="M7 3.5 H21 V10 Q21 17.4 14 18.2 Q7 17.4 7 10 Z"
          fill="var(--cup-fill)" stroke="var(--cup-outline)" strokeWidth="0.9" />
        {/* shine */}
        <path d="M9 5.2 Q8.8 9.5 10.2 12.4"
          fill="none" stroke="var(--trophy-shine)" strokeOpacity="0.55" strokeWidth="1.1" strokeLinecap="round" />
        {/* stem and base */}
        <rect x="12.6" y="18" width="2.8" height="3.6" fill="var(--cup-outline)" />
        <rect x="8.6" y="21.4" width="10.8" height="3.4" rx="1.2"
          fill="var(--cup-fill)" stroke="var(--cup-outline)" strokeWidth="0.9" />
        <text x="14" y="13.6" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif"
          fontSize="8.5" fontWeight="800" fill="var(--cup-text)">{rank}</text>
      </svg>
    </span>
  );
}
