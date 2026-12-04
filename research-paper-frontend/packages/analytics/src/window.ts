import type { ChainRow, ChainSnapshot, PcrScope } from './schema';

export function rowsForScope(
  snapshot: ChainSnapshot,
  scope: PcrScope,
  windowStrikes: number,
): readonly ChainRow[] {
  if (scope === 'FULL_EXPIRY') return snapshot.rows;
  if (snapshot.spot === null || snapshot.rows.length === 0) return [];

  let atmIndex = 0;
  for (let index = 1; index < snapshot.rows.length; index++) {
    const candidate = snapshot.rows[index];
    const current = snapshot.rows[atmIndex];
    if (
      candidate !== undefined &&
      current !== undefined &&
      Math.abs(candidate.strike - snapshot.spot) < Math.abs(current.strike - snapshot.spot)
    )
      atmIndex = index;
  }
  return snapshot.rows.slice(Math.max(0, atmIndex - windowStrikes), atmIndex + windowStrikes + 1);
}
