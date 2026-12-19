/** Exponential backoff with "full jitter" (delay = random(0, min(max, base * 2^n))). */
export class Backoff {
  private attempt = 0

  constructor(
    private readonly baseMs = 2000,
    private readonly maxMs = 120_000,
    private readonly random: () => number = Math.random,
    /** floor so a lucky jitter roll can't hammer the relays */
    private readonly minMs = 1000
  ) {}

  next(): number {
    const ceiling = Math.min(this.maxMs, this.baseMs * 2 ** this.attempt)
    this.attempt = Math.min(this.attempt + 1, 30)
    return Math.max(this.minMs, Math.floor(this.random() * ceiling))
  }

  reset() {
    this.attempt = 0
  }

  get attempts() {
    return this.attempt
  }
}
