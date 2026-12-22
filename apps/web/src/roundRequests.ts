// Tracks requests per round so a slow, superseded response can never overwrite newer data.
// Pure (no React), so the rule is unit-tested.

export interface RequestGuard {
  /** Call when a request for `round` starts; returns its ticket. */
  start(round: number): number;
  /** True if `ticket` is still the newest request for `round` (older ones must be ignored). */
  isLatest(round: number, ticket: number): boolean;
  /** Call when a request settles (success or failure). */
  finish(round: number, ticket: number): void;
  /** True while a request for `round` is in flight (used to avoid duplicate prefetches). */
  isPending(round: number): boolean;
}

export function createRequestGuard(): RequestGuard {
  let next = 0;
  const latest = new Map<number, number>();
  const pending = new Set<number>();
  return {
    start(round) {
      const ticket = ++next;
      latest.set(round, ticket);
      pending.add(round);
      return ticket;
    },
    isLatest: (round, ticket) => latest.get(round) === ticket,
    finish(round, ticket) {
      if (latest.get(round) === ticket) pending.delete(round);
    },
    isPending: round => pending.has(round),
  };
}

/**
 * What the page shows for the selected round: only that round's own cached response.
 * A response for any other round, however late it arrives, can't appear under this title.
 * undefined = not loaded yet (skeleton contents in the card frames).
 */
export function matchesForRound<T>(cache: Record<number, T>, round: number | null): T | undefined {
  return round === null ? undefined : cache[round];
}

/** Rounds to prefetch around the one on screen: the previous and next, within 1…maxRound. */
export function neighbourRounds(round: number, maxRound: number): number[] {
  return [round - 1, round + 1].filter(r => r >= 1 && r <= maxRound);
}
