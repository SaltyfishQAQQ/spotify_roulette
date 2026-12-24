export const RIGHT = 100;
export const WRONG = 75;
export const MAX_SPEED_BONUS = 100;

/**
 * Each owner you find is worth 100 and each wrong tap costs 75, but a round
 * never goes below zero. The speed bonus needs a perfect answer that was
 * locked in, so tapping everyone at once doesn't pay.
 */
export function scoreAnswer(owners: string[], picks: string[], lockedFraction: number | null): number {
  const right = picks.filter((p) => owners.includes(p)).length;
  const wrong = picks.length - right;
  const perfect = wrong === 0 && right === owners.length;
  const bonus = perfect && lockedFraction !== null ? Math.round(MAX_SPEED_BONUS * (1 - Math.min(1, Math.max(0, lockedFraction)))) : 0;
  return Math.max(0, right * RIGHT - wrong * WRONG + bonus);
}
