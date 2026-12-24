/** Allows `max` tries per key in each time window. */
export class Limiter {
  private readonly counts = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  full(key: string): boolean {
    const c = this.counts.get(key);
    return !!c && c.resetAt > Date.now() && c.count >= this.max;
  }

  /** Counts one try. False once the limit is used up. */
  take(key: string): boolean {
    if (this.full(key)) return false;
    const c = this.counts.get(key);
    if (c && c.resetAt > Date.now()) c.count++;
    else this.counts.set(key, { count: 1, resetAt: Date.now() + this.windowMs });
    return true;
  }

  /** Forgets keys whose window is over. */
  sweep() {
    for (const [key, c] of this.counts) if (c.resetAt <= Date.now()) this.counts.delete(key);
  }
}
