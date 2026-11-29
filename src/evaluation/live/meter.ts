/**
 * The one door every billable request of a live run goes through: a `fetch` that works out the most a request can
 * cost before it is sent, has the budget set that aside or refuse, and afterwards reads from the service's own answer
 * what was used. It is given to the Anthropic client as its `fetch`, so nothing the client or the request flow does
 * (a second answer asked for, a reply format tried again, a quick model thinking aloud) can spend past it.
 *
 * Two figures are worked out for every request, and they are kept apart (docs/engine-architecture-proposal.md §36):
 *
 *  - BY THE SERVICE'S LIMITS: what the service's own published rules cannot let one request pass. What goes in is no
 *    more than the model takes at all (a longer request is turned away, and a request turned away is not charged), at
 *    the dearest price input has (written to the one-hour cache: twice the input price); what comes out is no more
 *    than the request's own `max_tokens`, thinking included; and a tenth more on all of it, which a workspace set to
 *    run in the United States only pays without the request asking. Nothing about how the service counts tokens, or
 *    what it adds around a request, is assumed. This is the figure a run sets aside unless told otherwise.
 *  - BY ITS CONTENTS: an estimate, lower. No more tokens than the request has bytes, each picture at the most a
 *    picture can count, and an allowance for what the service adds (how tools, the reply format and thinking are put
 *    to the model). It rests on two things that cannot be checked from outside: that a token is never less than a
 *    byte (the service's way of counting is not published), and that what it adds fits the allowance (it publishes a
 *    size for tools only). It is reported beside the first, and a run can be told to set this one aside instead; it
 *    is then a limit kept by an estimate, and says so.
 *
 * A request is let through only if nothing in it can be charged for in a way neither figure covers: a field, a
 * kind of tool or an early-access feature the runner does not know is refused (a tool the service runs by itself
 * asks the model again and again, and is charged for each time; a search costs by the search).
 * A model with no price here is refused: a maximum that cannot be worked out is not a maximum.
 *
 * It never keeps a request's headers (the key is one), and nothing it records holds them.
 */
import { CLAUDE_MODELS, isClaudeModel, US_ONLY, usageCost } from '../../core/ai/claude';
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
  'claude-haiku-5-5': { input: CLAUDE_MODELS['claude-haiku-5-5'].over.input, output: CLAUDE_MODELS['claude-haiku-5-5'].over.output },
};
/** The dearest model the service may answer with in another's place after a refusal (an Opus before 5.5): an assumption, so a run asks without it. */
export const DEAREST_FALLBACK: Rates = { input: 5, output: 25 };
/** Writing input to the one-hour cache costs twice the input price; to the five-minute cache, a quarter more. */
const CACHE_1H = 2;
const CACHE_5M = 1.25;
/**
 * The most tokens these models take in at all (the service's documentation: "If the input alone already exceeds the
 * model's context window, the API returns a 400"). The same for the three models priced here.
 */
export const WINDOW_TOKENS = 1_000_000;
/** The estimate by contents: tokens the service may add around a request that are not in its bytes. Not a proven bound. */
export const ALLOWANCE_TOKENS = 4_000;
/** The estimate by contents: the most one picture counts as (the service's documentation, for these models). */
export const PICTURE_TOKENS = 4_784;

/** What a request may hold. Anything else could be charged for in a way the two figures do not cover. */
const FIELDS = new Set(['model', 'max_tokens', 'messages', 'system', 'stream', 'output_config', 'tools', 'tool_choice', 'stop_sequences', 'thinking', 'metadata', 'fallbacks']);
const BLOCKS = new Set(['text', 'image', 'tool_use', 'tool_result', 'thinking', 'redacted_thinking']);
/** Early-access features a request may name, and the field that must come with each. */
const FEATURES: Record<string, string> = { 'server-side-fallback-2026-07-01': 'fallbacks' };

export interface MaxCost {
  model: string;
  /** By the service's limits: the hard figure. With `fallbacks` in the request it holds only if no dearer model answers. */
  limitsUsd: number;
  /** By its contents: the estimate (never above `limitsUsd`). */
  contentsUsd: number;
  /** The tokens in that the estimate allows: bytes, pictures at their most, the allowance. */
  contentsTokens: number;
  bytes: number;
  pictures: number;
  /** How the hard figure was worked out, in words. */
  how: string;
}

const utf8 = (text: string): number => new TextEncoder().encode(text).length;

/** The kinds of the parts of the messages, or what is wrong with them. */
function partsOf(messages: unknown): { pictures: number } | { unknown: string } {
  let pictures = 0;
  const walk = (content: unknown): string | null => {
    if (typeof content === 'string' || content === undefined) return null;
    if (!Array.isArray(content)) return 'a message this runner cannot read';
    for (const block of content as { type?: unknown; content?: unknown }[]) {
      const type = typeof block?.type === 'string' ? block.type : '';
      if (!BLOCKS.has(type)) return `a part of a kind this runner has no price for ("${type}")`;
      if (type === 'image') pictures++;
      if (type === 'tool_result') {
        const inner = walk(block.content);
        if (inner) return inner;
      }
    }
    return null;
  };
  if (!Array.isArray(messages)) return { unknown: 'The request has no messages this runner can read.' };
  for (const m of messages as { content?: unknown }[]) {
    const wrong = walk(m?.content);
    if (wrong) return { unknown: `The request holds ${wrong}.` };
  }
  return { pictures };
}

/**
 * The most a request can cost, from its body (and the early-access features its headers name). `{ unknown }`: it
 * cannot be worked out, and the request must not be sent.
 */
export function maxCostOf(bodyText: string, features: string | null = null): MaxCost | { unknown: string } {
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    return { unknown: 'The request is not one this runner can read.' };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { unknown: 'The request is not one this runner can read.' };
  const model = typeof body.model === 'string' ? body.model : '';
  const rates = DEAREST[model];
  if (!rates) return { unknown: `No price is known here for the model "${model}".` };
  const out = body.max_tokens;
  if (typeof out !== 'number' || !(out > 0)) return { unknown: 'The request sets no limit on the length of the answer.' };
  const strange = Object.keys(body).filter((k) => !FIELDS.has(k));
  if (strange.length) return { unknown: `The request asks for something this runner has no price for (${strange.map((k) => `"${k}"`).join(', ')}).` };
  // Only tools the app itself answers: one the service runs asks the model again by itself, and each time is charged.
  const served = (Array.isArray(body.tools) ? (body.tools as { type?: unknown; name?: unknown }[]) : []).filter((t) => t?.type !== undefined && t.type !== 'custom');
  if (body.tools !== undefined && !Array.isArray(body.tools)) return { unknown: 'The request names tools this runner cannot read.' };
  if (served.length) return { unknown: `The request has a tool the service runs by itself (${served.map((t) => `"${String(t.type)}"`).join(', ')}): what that costs is not in the request.` };
  for (const f of (features ?? '').split(',').map((x) => x.trim()).filter(Boolean)) {
    if (!(f in FEATURES) || body[FEATURES[f]] === undefined) return { unknown: `The request asks for an early-access feature this runner has no price for ("${f}").` };
  }
  const parts = partsOf(body.messages);
  if ('unknown' in parts) return parts;

  const bytes = utf8(bodyText);
  const fallback = body.fallbacks !== undefined;
  // By the service's limits.
  const own = (WINDOW_TOKENS * rates.input * CACHE_1H + out * rates.output) * US_ONLY;
  const other = fallback ? (WINDOW_TOKENS * DEAREST_FALLBACK.input * CACHE_1H + out * DEAREST_FALLBACK.output) * US_ONLY : 0;
  const limitsUsd = (own + other) / 1e6;
  // By its contents.
  const contentsTokens = Math.min(WINDOW_TOKENS, bytes + parts.pictures * PICTURE_TOKENS + ALLOWANCE_TOKENS);
  const cached = bodyText.includes('"ttl":"1h"') ? CACHE_1H : bodyText.includes('"cache_control"') ? CACHE_5M : 1;
  const ownC = (contentsTokens * rates.input * cached + out * rates.output) * US_ONLY;
  const otherC = fallback ? (contentsTokens * DEAREST_FALLBACK.input * CACHE_1H + out * DEAREST_FALLBACK.output) * US_ONLY : 0;
  const n = (v: number) => v.toLocaleString('en');
  return {
    model,
    limitsUsd,
    contentsUsd: Math.min(limitsUsd, (ownC + otherC) / 1e6),
    contentsTokens,
    bytes,
    pictures: parts.pictures,
    how: `at most ${n(WINDOW_TOKENS)} tokens in (all the model takes) at $${(rates.input * CACHE_1H).toFixed(2)} a million, at most ${n(out)} out at $${rates.output.toFixed(2)}, and a tenth more should it run in the United States only${fallback ? `; and the same again at $${(DEAREST_FALLBACK.input * CACHE_1H).toFixed(2)} and $${DEAREST_FALLBACK.output.toFixed(2)} should another model answer after a refusal (taking it that none dearer does)` : ''}`,
  };
}

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number } | null;
  iterations?: { type?: string }[] | null;
  inference_geo?: string | null;
  service_tier?: string | null;
  server_tool_use?: Record<string, number> | null;
}

/**
 * What a finished request cost by the service's own count. `{ unknown }`: it cannot be said, and why (another model
 * answered; it was served in a way this runner has no price for).
 */
export function costOf(asked: string, served: string | null, usage: Usage): { usd: number } | { unknown: string } {
  if (served && served !== asked) return { unknown: `another model answered (${served}): its price is not worked out here` };
  if ((usage.iterations ?? []).some((i) => i.type && i.type !== 'message')) return { unknown: 'the service reported work besides the answer, which this runner cannot price' };
  if (Object.values(usage.server_tool_use ?? {}).some((n) => n > 0)) return { unknown: 'the service reported a tool it ran by itself, which this runner cannot price' };
  if (usage.service_tier && usage.service_tier !== 'standard') return { unknown: `the service answered on its "${usage.service_tier}" tier, which this runner has no price for` };
  if (usage.inference_geo && !['us', 'global', 'not_available'].includes(usage.inference_geo)) return { unknown: `the service ran the request in "${usage.inference_geo}", which this runner has no price for` };
  if (!isClaudeModel(asked) || typeof usage.input_tokens !== 'number' || typeof usage.output_tokens !== 'number') return { unknown: 'the service reported use this runner cannot price' };
  const cost = usageCost(asked, { ...usage, input_tokens: usage.input_tokens, output_tokens: usage.output_tokens }).cost;
  return cost === null ? { unknown: 'the service reported use this runner cannot price' } : { usd: cost };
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
  /** Why nothing more is sent, once a figure the run rested on has turned out wrong. */
  readonly tripped: string | null;
}

export interface MeterOptions {
  /** The most requests the run may send in all: a stop for anything that would go on asking. */
  maxRequests: number;
  /** Names the requests that follow (the case and what is asked), for the record. */
  label?: () => string;
  /**
   * Which figure is set aside for a request. 'limits' (when not said): by the service's limits, the hard figure.
   * 'contents': the estimate by what the request holds. Lower, and not a guarantee.
   */
  reserve?: 'limits' | 'contents';
}

const MESSAGES = /\/v1\/messages(\?|$)/;
/** How the service answers when a spending limit set at the provider has been reached, or the credit has run out. */
const PROVIDER_LIMIT = /You have reached your specified (workspace )?API usage limits|enforced_spend_limit_reached|credit balance is too low/i;

/** A `fetch` that spends only within the budget. */
export function meter(budget: Budget, inner: typeof fetch, options: MeterOptions): Meter {
  const pending = new Set<Promise<void>>();
  let sent = 0;
  let tripped: string | null = null;
  const by = options.reserve ?? 'limits';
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
    if (tripped) refuse(tripped);
    const bodyText = init!.body as string;
    // (One header is read, by name, for the early-access features the request names. No header is kept.)
    const max = maxCostOf(bodyText, new Headers(init!.headers).get('anthropic-beta'));
    if ('unknown' in max) return refuse(max.unknown);
    const held = budget.reserve(by === 'contents' ? max.contentsUsd : max.limitsUsd, label, { by, limitsUsd: max.limitsUsd, contentsUsd: max.contentsUsd, contentsTokens: max.contentsTokens, bytes: max.bytes });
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
      // Turned away by the service (an error status). Its billing page: "Failed requests aren't charged."
      budget.settle(held, 0, `the service answered ${res.status}: a request that fails is not charged`);
      // The provider's own spending limit (the workspace's, the organization's, or the credit run out) answers so.
      // Nothing more will be answered until it is lifted: the run stops, and says whose limit it was.
      const said = await res
        .clone()
        .text()
        .catch(() => '');
      if (PROVIDER_LIMIT.test(said)) {
        let message = said;
        try {
          message = (JSON.parse(said) as { error?: { message?: string } }).error?.message ?? said;
        } catch {
          // (Not the service's usual form: said as it came.)
        }
        tripped ??= `Stopped: the provider's own spending limit has been reached (the service answered ${res.status}: "${message.slice(0, 200)}"). Nothing more is sent.`;
      }
      return res;
    }
    const streamed = (res.headers.get('content-type') ?? '').includes('text/event-stream');
    const copy = res.clone();
    const done = copy
      .text()
      .then((text) => {
        const { usage, model, whole } = readAnswer(text, streamed);
        const cost = usage && whole ? costOf(max.model, model, usage) : { unknown: 'the answer broke off before the service said what was used' };
        const tokensIn = usage ? (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) : null;
        // The estimate by contents, checked against what the service counted: more tokens in than it allowed means
        // the estimate was wrong. A run that set the estimate aside stops there; one that set the hard figure aside
        // did not rest on it, and says what it saw.
        const past = tokensIn !== null && tokensIn > max.contentsTokens ? `the service counted ${tokensIn.toLocaleString('en')} tokens in, more than the estimate by contents allowed (${max.contentsTokens.toLocaleString('en')})` : null;
        const us = usage?.inference_geo === 'us' ? ', run in the United States only (a tenth more)' : '';
        budget.settle(held, 'usd' in cost ? cost.usd : null, 'usd' in cost ? `${max.model}${us}${past ? `; ${past}` : ''}` : cost.unknown, { in: tokensIn, out: usage?.output_tokens ?? null });
        if (past && by === 'contents') tripped ??= `Stopped: ${past}. The run set that estimate aside, so nothing more is sent.`;
        if ('usd' in cost && cost.usd > (by === 'contents' ? max.contentsUsd : max.limitsUsd) + 1e-9) tripped ??= `Stopped: a request cost $${cost.usd.toFixed(3)}, more than the most worked out for it before it was sent ($${(by === 'contents' ? max.contentsUsd : max.limitsUsd).toFixed(3)}). Nothing more is sent.`;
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
    get tripped() {
      return tripped;
    },
  };
}
