// Rows must already be sorted by points, exact count, then outcome count (descending).
// Assign standard competition ranks: equal values share a rank, next rank skips.
// e.g. [10, 8, 8, 6] → ranks [1, 2, 2, 4]
export function assignRanks(rows: { points: number; exactCount: number; outcomeCount: number }[]): number[] {
  const ranks: number[] = new Array(rows.length);
  let i = 0;
  while (i < rows.length) {
    let j = i;
    // Find all rows tied at the same tiebreaker values
    while (
      j < rows.length &&
      rows[j].points === rows[i].points &&
      rows[j].exactCount === rows[i].exactCount &&
      rows[j].outcomeCount === rows[i].outcomeCount
    ) {
      j++;
    }
    for (let k = i; k < j; k++) ranks[k] = i + 1;
    i = j;
  }
  return ranks;
}
