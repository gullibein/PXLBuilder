/**
 * The spending limit of a live run (docs/engine-architecture-proposal.md §35, §36). What it guarantees is this
 * arithmetic; how good the figure set aside for each request is, is the meter's business (meter.ts).
 *
 * Before a request is sent, the most it can possibly cost is set aside. A request whose maximum does not fit in what
 * is left is refused: it is never sent. While a request is in flight its maximum stays set aside, so two requests at
 * once cannot together pass the limit. When the answer has come, what it really cost takes the place of the maximum.
 * A request whose cost cannot be known (the connection broke; another model than the one asked answered) keeps
 * counting at its maximum for good: unknown is never taken to be nothing.
 *
 * So at every moment: known + unknown (at their maxima) + in flight (at their maxima) is at most the limit.
 *
 * Amounts are whole millionths of a dollar, rounded up, so sums do not drift.
 */
const MICRO = 1_000_000;
/** Dollars as millionths, rounded up. */
export const micro = (usd: number): number => Math.ceil(usd * MICRO - 1e-9);
export const dollars = (millionths: number): number => millionths / MICRO;

export interface Reservation {
  id: number;
  label: string;
  /** What is set aside for the request, in millionths of a dollar. */
  max: number;
  detail?: Detail;
}

/** The two figures worked out for a request before it is sent (meter.ts), and which of them was set aside. */
export interface Detail {
  by: 'limits' | 'contents';
  /** By the service's own limits: the hard figure. */
  limitsUsd: number;
  /** By what the request holds: an estimate. */
  contentsUsd: number;
  /** The tokens in that the estimate allows. */
  contentsTokens: number;
  bytes: number;
}

export interface Entry {
  label: string;
  /** What was set aside for it. */
  maxUsd: number;
  detail?: Detail;
  /** What it cost; null: unknown (it counts at `maxUsd`). */
  usd: number | null;
  note: string;
  tokensIn: number | null;
  tokensOut: number | null;
}

export interface Refusal {
  refused: true;
  label: string;
  maxUsd: number;
  leftUsd: number;
  why: string;
}

export class Budget {
  private readonly limit: number;
  private known = 0;
  private unknown = 0;
  private readonly held = new Map<number, Reservation>();
  private nextId = 1;
  /** Every request that was sent, as it was settled. */
  readonly entries: Entry[] = [];
  /** Every request that was refused, never sent. */
  readonly refusals: Refusal[] = [];

  constructor(limitUsd: number) {
    if (!(limitUsd > 0) || !Number.isFinite(limitUsd)) throw new Error('A live run needs a spending limit above zero.');
    this.limit = micro(limitUsd);
  }

  get limitUsd(): number {
    return dollars(this.limit);
  }
  /** Set aside for requests in flight. */
  get reservedUsd(): number {
    return dollars([...this.held.values()].reduce((n, r) => n + r.max, 0));
  }
  get knownUsd(): number {
    return dollars(this.known);
  }
  /** What the requests of unknown cost may have cost at most. */
  get unknownAtMostUsd(): number {
    return dollars(this.unknown);
  }
  get unknownRequests(): number {
    return this.entries.filter((e) => e.usd === null).length;
  }
  /** What the limit has to cover as things stand: known, unknown at their maxima, in flight at their maxima. */
  get committedUsd(): number {
    return dollars(this.committed());
  }
  get leftUsd(): number {
    return dollars(this.limit - this.committed());
  }
  private committed(): number {
    let n = this.known + this.unknown;
    for (const r of this.held.values()) n += r.max;
    return n;
  }

  /** Sets a request's maximum aside, or refuses it. A refused request must not be sent. */
  reserve(maxUsd: number, label: string, detail?: Detail): Reservation | Refusal {
    const max = micro(maxUsd);
    const left = this.limit - this.committed();
    if (!(maxUsd >= 0) || !Number.isFinite(maxUsd) || max > left) {
      const refusal: Refusal = {
        refused: true,
        label,
        maxUsd,
        leftUsd: dollars(left),
        why: Number.isFinite(maxUsd) ? `It could cost up to $${maxUsd.toFixed(2)}, and $${dollars(left).toFixed(2)} of the $${this.limitUsd.toFixed(2)} limit is left${this.held.size ? ` (with $${this.reservedUsd.toFixed(2)} set aside for ${this.held.size} request${this.held.size === 1 ? '' : 's'} in flight)` : ''}.` : 'What it could cost at most is not known.',
      };
      this.refusals.push(refusal);
      return refusal;
    }
    const r: Reservation = { id: this.nextId++, label, max, ...(detail ? { detail } : {}) };
    this.held.set(r.id, r);
    return r;
  }

  /**
   * The request is over. `usd`: what it cost by the service's own count; null: not known, and it goes on counting at
   * its maximum. A cost above the maximum (the bound was wrong) is counted as it is, and said.
   */
  settle(r: Reservation, usd: number | null, note: string, tokens: { in: number | null; out: number | null } = { in: null, out: null }): void {
    if (!this.held.delete(r.id)) return;
    if (usd === null) this.unknown += r.max;
    else this.known += micro(usd);
    const over = usd !== null && micro(usd) > r.max;
    this.entries.push({ label: r.label, maxUsd: dollars(r.max), ...(r.detail ? { detail: r.detail } : {}), usd, note: over ? `${note} (above what was set aside for it before it was sent: that figure was wrong)` : note, tokensIn: tokens.in, tokensOut: tokens.out });
  }

  /** In one line, for the report and the log. */
  line(): string {
    const parts = [`known $${this.knownUsd.toFixed(3)}`];
    if (this.unknownRequests) parts.push(`unknown at most $${this.unknownAtMostUsd.toFixed(2)} (${this.unknownRequests} request${this.unknownRequests === 1 ? '' : 's'})`);
    if (this.held.size) parts.push(`in flight at most $${this.reservedUsd.toFixed(2)}`);
    return `${parts.join(' + ')} = at most $${this.committedUsd.toFixed(2)} of the $${this.limitUsd.toFixed(2)} limit`;
  }
}
