/**
 * The one door every billable request of a live run goes through: a `fetch` that works out the most a request can
 * cost before it is sent, has the budget set that aside or refuse, and afterwards reads from the service's own answer
 * what was used. It is given to the Anthropic client as its `fetch`, so nothing the client or the request flow does
 * (a second answer asked for, a reply format tried again, a quick model thinking aloud) can spend past it.
 *
 * The most a request can cost, worked out from the request itself, never from an estimate:
 *  - what goes in: no more tokens than the request has bytes (a token is never less than a byte of what is sent),
 *    plus an allowance for what the service adds around it, at the dearest price that input can have (written to the
 *    one-hour cache: twice the input price);
 *  - what comes out: no more than the request's own `max_tokens` (thinking included), at the output price;
 *  - where the request lets the service answer with another model after a refusal: the same again at the dearest
 *    price such a model has.
 * A model with no price here is refused: a maximum that cannot be worked out is not a maximum.
 *
 * It never keeps a request's headers (the key is one), and nothing it records holds them.
 */
import { CLAUDE_MODELS, isClaudeModel, usageCost } from '../../core/ai/claude';
import type { Budget, Refusal } from './budget';

/** US$ per million tokens. */
interface Rates {
  input: number;
  output: number;
}

/** The dearest prices a request to each model can meet (Haiku costs more past 100,000 tokens of prompt). */
const DEAREST: Record<string, Rates> = {
  'claude-opus-5-5': { input: CLAUDE_MODELS['claude-opus-5-5'].input, output: CLAUDE_MODELS['claude-opus-5-5'].output },
  'claude-sonnet-5-5': { input: CLAUDE_MODELS['claude-sonnet-5-5'].input, output: CLAUDE_MODELS['claude-sonnet-5-5'].output },
  'claude-haiku-5-5': { input: 0.5, output: 2.5 },
};
/** The dearest model the service may answer with in another's place after a refusal (an Opus before 5.5). */
export const DEAREST_FALLBACK: Rates = { input: 5, output: 25 };
/** Writing input to the one-hour cache costs twice the input price; to the five-minute cache, a quarter more. */
const CACHE_1H = 2;
const CACHE_5M = 1.25;
/** Tokens the service may add around a request that are not in its bytes (how tools and the reply format are put to the model). */
export const ALLOWANCE_TOKENS = 4_000;

export interface MaxCost {
  usd: number;
  model: string;
  /** How it was worked out, in words. */
  how: string;
}

const utf8 = (text: string): number => new TextEncoder().encode(text).length;

/** The most a request can cost, from its body. `{ unknown }`: it cannot be worked out, and the request must not be sent. */
export function maxCostOf(bodyText: string): MaxCost | { unknown: string } {
  let body: { model?: unknown; max_tokens?: unknown; fallbacks?: unknown; speed?: unknown };
  try {
    body = JSON.parse(bodyText) as typeof body;
  } catch {
    return { unknown: 'The request is not one this runner can read.' };
  }
  const model = typeof body.model === 'string' ? body.model : '';
  const rates = DEAREST[model];
  if (!rates) return { unknown: `No price is known here for the model "${model}".` };
  const out = body.max_tokens;
  if (typeof out !== 'number' || !(out > 0)) return { unknown: 'The request sets no limit on the length of the answer.' };
  // (Fast answers cost twice as much.)
  const speed = body.speed === 'fast' ? 2 : 1;
  const tokensIn = utf8(bodyText) + ALLOWANCE_TOKENS;
  const cached = bodyText.includes('"ttl":"1h"') ? CACHE_1H : bodyText.includes('"cache_control"') ? CACHE_5M : 1;
  const own = ((tokensIn * rates.input * cached + out * rates.output) * speed) / 1e6;
  const other = body.fallbacks !== undefined ? (tokensIn * DEAREST_FALLBACK.input * CACHE_1H + out * DEAREST_FALLBACK.output) / 1e6 : 0;
  return {
    usd: own + other,
    model,
    how: `at most ${tokensIn.toLocaleString('en')} tokens in (its ${utf8(bodyText).toLocaleString('en')} bytes and ${ALLOWANCE_TOKENS.toLocaleString('en')}) at $${(rates.input * cached * speed).toFixed(2)} a million, at most ${out.toLocaleString('en')} out at $${(rates.output * speed).toFixed(2)}${other ? `, and the same again at $${(DEAREST_FALLBACK.input * CACHE_1H).toFixed(2)} and $${DEAREST_FALLBACK.output.toFixed(2)} should another model answer after a refusal` : ''}`,
  };
}

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number } | null;
  iterations?: { type?: string }[] | null;
}

/** What a finished request cost by the service's own count. null: it cannot be said (another model answered part of it; a model with no price). */
export function costOf(asked: string, served: string | null, usage: Usage): number | null {
  if (served && served !== asked) return null;
  if ((usage.iterations ?? []).some((i) => i.type && i.type !== 'message')) return null;
  if (!isClaudeModel(asked) || typeof usage.input_tokens !== 'number' || typeof usage.output_tokens !== 'number') return null;
  return usageCost(asked, { ...usage, input_tokens: usage.input_tokens, output_tokens: usage.output_tokens }).cost;
}

/** The usage a streamed or whole answer reports, and whether the answer came to its end. */
export function readAnswer(text: string, streamed: boolean): { usage: Usage | null; model: string | null; whole: boolean } {
  if (!streamed) {
    try {
      const m = JSON.parse(text) as { usage?: Usage; model?: string };
      return { usage: m.usage ?? null, model: m.model ?? null, whole: !!m.usage };
    } catch {
      return { usage: null, model: null, whole: false };
    }
  }
  let usage: Usage | null = null;
  let model: string | null = null;
  let whole = false;
  for (const line of text.split('\n')) {
    if (!line.startsWith('data:')) continue;
    let ev: { type?: string; message?: { usage?: Usage; model?: string }; usage?: Usage };
    try {
      ev = JSON.parse(line.slice(5)) as typeof ev;
    } catch {
      continue;
    }
    if (ev.type === 'message_start' && ev.message) {
      usage = { ...ev.message.usage };
      model = ev.message.model ?? null;
    } else if (ev.type === 'message_delta' && ev.usage) usage = { ...(usage ?? {}), ...ev.usage };
    else if (ev.type === 'message_stop') whole = true;
  }
  return { usage, model, whole };
}

export class BudgetRefused extends Error {
  constructor(readonly refusal: Refusal) {
    super(`Not sent, to keep within the spending limit. ${refusal.why}`);
    this.name = 'BudgetRefused';
  }
}

export interface Meter {
  fetch: typeof fetch;
  /** Resolves when every request sent so far has been settled (its answer read to the end). */
  idle(): Promise<void>;
  /** Requests sent. */
  readonly sent: number;
}

export interface MeterOptions {
  /** The most requests the run may send in all: a stop for anything that would go on asking. */
  maxRequests: number;
  /** Names the requests that follow (the case and what is asked), for the record. */
  label?: () => string;
}

const MESSAGES = /\/v1\/messages(\?|$)/;

/** A `fetch` that spends only within the budget. */
export function meter(budget: Budget, inner: typeof fetch, options: MeterOptions): Meter {
  const pending = new Set<Promise<void>>();
  let sent = 0;
  const metered = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const label = `${options.label?.() ?? 'request'} #${sent + 1}`;
    const refuse = (why: string): never => {
      const refusal: Refusal = { refused: true, label, maxUsd: NaN, leftUsd: budget.leftUsd, why };
      budget.refusals.push(refusal);
      throw new BudgetRefused(refusal);
    };
    // Only what this runner knows the price of is let through: an answer asked of a model. Anything else is not sent.
    if ((init?.method ?? 'GET').toUpperCase() !== 'POST' || !MESSAGES.test(url)) refuse(`The runner sends only requests for an answer; this was ${(init?.method ?? 'GET').toUpperCase()} ${url.replace(/^https?:\/\/[^/]+/, '')}.`);
    if (typeof init?.body !== 'string') refuse('The request has no body this runner can read to work out its cost.');
    if (sent >= options.maxRequests) refuse(`The run has sent ${sent} requests, the most it may (${options.maxRequests}).`);
    const bodyText = init!.body as string;
    const max = maxCostOf(bodyText);
    if ('unknown' in max) return refuse(max.unknown);
    const held = budget.reserve(max.usd, label);
    if ('refused' in held) throw new BudgetRefused(held);
    sent++;
    let res: Response;
    try {
      res = await inner(input, init);
    } catch (e) {
      // Nothing came back. Whether the service began to answer is not known: it counts at its maximum.
      budget.settle(held, null, `no answer came back (${(e as Error).message || 'connection failed'}); whether it was charged is not known`);
      throw e;
    }
    if (!res.ok) {
      // Refused by the service (an error status): such a request is not charged.
      budget.settle(held, 0, `the service answered ${res.status}: not charged`);
      return res;
    }
    const streamed = (res.headers.get('content-type') ?? '').includes('text/event-stream');
    const copy = res.clone();
    const done = copy
      .text()
      .then((text) => {
        const { usage, model, whole } = readAnswer(text, streamed);
        const usd = usage && whole ? costOf(max.model, model, usage) : null;
        const tokensIn = usage ? (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) : null;
        budget.settle(held, usd, usd !== null ? `${max.model}` : !usage || !whole ? 'the answer broke off before the service said what was used' : model && model !== max.model ? `another model answered (${model}): its price is not worked out here` : 'the service reported use this runner cannot price', { in: tokensIn, out: usage?.output_tokens ?? null });
      })
      .catch((e: Error) => budget.settle(held, null, `the answer broke off (${e.message || 'connection lost'})`))
      .finally(() => void pending.delete(done));
    pending.add(done);
    return res;
  };
  return {
    fetch: metered as typeof fetch,
    idle: async () => {
      while (pending.size) await Promise.all([...pending]);
    },
    get sent() {
      return sent;
    },
  };
}
