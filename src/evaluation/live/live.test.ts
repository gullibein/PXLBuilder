/**
 * V1.5b: the live runner's spending controls, proven without a model (docs/engine-architecture-proposal.md §35, §36).
 * Every "network" here is a function in this file that answers from a script. No request leaves the machine; the
 * key is a made-up one.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { AIRequestBody, AIResponse } from '../../core/ai/protocol';
import type { AIProvider } from '../../core/ai/provider';
import { createBuiltinRegistry } from '../../core/components/builtin';
import { clearDiagnostics } from '../../editor/ai/diagnostics';
import { setAIProvider } from '../../editor/ai/runPrompt';
import { holdsAKey, readRecording } from '../replay';
import { Budget } from './budget';
import { ALLOWANCE_TOKENS, BudgetRefused, costOf, maxCostOf, meter, PICTURE_TOKENS, WINDOW_TOKENS } from './meter';
import { preflight } from './preflight';
import { liveClaude, realFetch } from './provider';
import { planText, runLive, type LivePlan } from './run';

const registry = createBuiltinRegistry();
// A made-up key of the shape of a real one: it must reach the "network" and be found nowhere else.
const KEY = 'sk-ant-api03-MADEUPkeyForTests_0123456789abcdefghij';
const URL_ = 'https://api.anthropic.com/v1/messages';

afterEach(() => {
  setAIProvider(null);
  clearDiagnostics();
});

/** A streamed answer as the service sends one. `stop: false`: the stream breaks off before its end. */
function streamed(text: string, usage: { in: number; out: number }, model = 'claude-haiku-5-5', stop = true): Response {
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const body =
    ev('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: usage.in, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }) +
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }) +
    ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text } }) +
    ev('content_block_stop', { index: 0 }) +
    (stop ? ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: usage.out } }) + ev('message_stop', {}) : '');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

/** A "network": answers from `answer`, and keeps what reached it. */
function network(answer: (n: number, body: string) => Response | Promise<Response>) {
  const calls: { url: string; method: string; key: string | null; body: string }[] = [];
  const inner = (async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? 'GET', key: new Headers(init?.headers).get('x-api-key'), body: String(init?.body ?? '') });
    return answer(calls.length, String(init?.body ?? ''));
  }) as typeof fetch;
  return { inner, calls };
}

describe('the most a request can cost, worked out before it is sent', () => {
  const bytesOf = (text: string) => new TextEncoder().encode(text).length;
  const of = (body: object, features: string | null = null) => {
    const max = maxCostOf(JSON.stringify(body), features);
    if ('unknown' in max) throw new Error(max.unknown);
    return max;
  };
  // Opus 5.5: all the model takes in (1,000,000 tokens) at $8 (written to the one-hour cache: twice $4), the whole
  // room for the answer at $20, and a tenth more (a workspace set to run in the United States only).
  const OPUS = ((WINDOW_TOKENS * 8 + 128_000 * 20) * 1.1) / 1e6;

  it('by the service\'s own limits: the same for a request of ten bytes and one of a hundred thousand, and nothing in it is counted', () => {
    const big = { model: 'claude-opus-5-5', max_tokens: 128_000, system: [{ type: 'text', text: 'x'.repeat(100_000), cache_control: { type: 'ephemeral', ttl: '1h' } }], messages: [] };
    const small = { model: 'claude-opus-5-5', max_tokens: 128_000, messages: [{ role: 'user', content: 'hi' }] };
    expect(OPUS).toBeCloseTo(11.616, 9);
    expect(of(big).limitsUsd).toBeCloseTo(OPUS, 9);
    expect(of(small).limitsUsd).toBeCloseTo(OPUS, 9);
    expect(of(big).how).toBe('at most 1,000,000 tokens in (all the model takes) at $8.00 a million, at most 128,000 out at $20.00, and a tenth more should it run in the United States only');
    // Less room for the answer, less set aside for it; the quick model at its dearest prices (a long prompt: $0.50 and $2.50).
    expect(of({ ...small, max_tokens: 1000 }).limitsUsd).toBeCloseTo(((WINDOW_TOKENS * 8 + 1000 * 20) * 1.1) / 1e6, 9);
    expect(of({ model: 'claude-haiku-5-5', max_tokens: 600, messages: [] }).limitsUsd).toBeCloseTo(((WINDOW_TOKENS * 1 + 600 * 2.5) * 1.1) / 1e6, 9);
    // Where another model may answer after a refusal: the same again at $5 (twice) and $25. That part is an assumption, and says so.
    const withOther = of({ ...small, fallbacks: 'default' }, 'server-side-fallback-2026-07-01');
    expect(withOther.limitsUsd).toBeCloseTo(OPUS + ((WINDOW_TOKENS * 10 + 128_000 * 25) * 1.1) / 1e6, 9);
    expect(withOther.how).toMatch(/and the same again at \$10\.00 and \$25\.00 should another model answer after a refusal \(taking it that none dearer does\)$/);
  });

  it('by its contents, an estimate kept apart: bytes as tokens, a picture at the most a picture counts, an allowance; never above the first figure', () => {
    const body = { model: 'claude-opus-5-5', max_tokens: 128_000, system: [{ type: 'text', text: 'x'.repeat(100_000), cache_control: { type: 'ephemeral', ttl: '1h' } }], messages: [] as object[] };
    const bytes = bytesOf(JSON.stringify(body));
    const max = of(body);
    expect([max.bytes, max.pictures, max.contentsTokens]).toEqual([bytes, 0, bytes + ALLOWANCE_TOKENS]);
    expect(max.contentsUsd).toBeCloseTo((((bytes + ALLOWANCE_TOKENS) * 8 + 128_000 * 20) * 1.1) / 1e6, 9);
    expect(max.contentsUsd).toBeLessThan(max.limitsUsd / 2);
    // A picture is not counted by its bytes (a flat one of a few hundred bytes counts as thousands of tokens).
    const pictured = { ...body, messages: [{ role: 'user', content: [{ type: 'text', text: 'this' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }] }] };
    const withPicture = of(pictured);
    expect(withPicture.pictures).toBe(1);
    expect(withPicture.contentsTokens).toBe(bytesOf(JSON.stringify(pictured)) + PICTURE_TOKENS + ALLOWANCE_TOKENS);
    // No cache asked for: the plain input price. A request of more bytes than the model takes tokens: the first figure.
    const plain = { model: 'claude-opus-5-5', max_tokens: 1000, messages: [{ role: 'user', content: 'hi' }] };
    expect(of(plain).contentsUsd).toBeCloseTo((((bytesOf(JSON.stringify(plain)) + ALLOWANCE_TOKENS) * 4 + 1000 * 20) * 1.1) / 1e6, 9);
    const huge = of({ ...body, system: [{ type: 'text', text: 'x'.repeat(1_200_000), cache_control: { type: 'ephemeral', ttl: '1h' } }] });
    expect(huge.contentsTokens).toBe(WINDOW_TOKENS);
    expect(huge.contentsUsd).toBeCloseTo(huge.limitsUsd, 9);
  });

  it('a request whose maximum cannot be worked out has none: an unknown model, no limit on the answer, a body that cannot be read', () => {
    expect(maxCostOf(JSON.stringify({ model: 'some-new-model', max_tokens: 100 }))).toEqual({ unknown: 'No price is known here for the model "some-new-model".' });
    expect(maxCostOf(JSON.stringify({ model: 'claude-opus-5-5' }))).toEqual({ unknown: 'The request sets no limit on the length of the answer.' });
    expect(maxCostOf('not json')).toEqual({ unknown: 'The request is not one this runner can read.' });
  });

  it('nor has one that asks for something charged in a way neither figure covers: a tool the service runs, a field or an early-access feature the runner does not know, a part of a kind it has no price for', () => {
    const base = { model: 'claude-opus-5-5', max_tokens: 1000, messages: [{ role: 'user', content: 'hi' }] };
    const why = (body: object, features: string | null = null) => maxCostOf(JSON.stringify(body), features) as { unknown?: string };
    // A search is charged by the search, and the service asks the model again after it, by itself.
    expect(why({ ...base, tools: [{ type: 'web_search_20260209', name: 'web_search' }] }).unknown).toBe('The request has a tool the service runs by itself ("web_search_20260209"): what that costs is not in the request.');
    expect(why({ ...base, tools: [{ type: 'code_execution_20260120', name: 'code_execution' }] }).unknown).toMatch(/a tool the service runs by itself/);
    // The app's own reply tool (it has no type: the app answers it) is let through.
    expect(why({ ...base, tools: [{ name: 'reply', description: 'x', input_schema: { type: 'object' } }], tool_choice: { type: 'auto' } }).unknown).toBeUndefined();
    for (const field of ['speed', 'inference_geo', 'service_tier', 'mcp_servers', 'context_management', 'container', 'something_new']) expect(why({ ...base, [field]: 'x' }).unknown).toBe(`The request asks for something this runner has no price for ("${field}").`);
    expect(why(base, 'fast-mode-2026-02-01').unknown).toBe('The request asks for an early-access feature this runner has no price for ("fast-mode-2026-02-01").');
    // The feature the app does name is let through only with its field in the request.
    expect(why(base, 'server-side-fallback-2026-07-01').unknown).toMatch(/early-access feature/);
    expect(why({ ...base, fallbacks: 'default' }, 'server-side-fallback-2026-07-01').unknown).toBeUndefined();
    expect(why({ ...base, messages: [{ role: 'user', content: [{ type: 'document', source: {} }] }] }).unknown).toBe('The request holds a part of a kind this runner has no price for ("document").');
  });

  it('what a finished request cost: the service\'s own count, at the prices that apply to how it was served; unknown where it was served in a way with no price here', () => {
    const used = { input_tokens: 10_000, output_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const opus = (10_000 * 4 + 1000 * 20) / 1e6;
    expect(costOf('claude-opus-5-5', 'claude-opus-5-5', used)).toEqual({ usd: opus });
    expect(costOf('claude-opus-5-5', 'claude-opus-5-5', { ...used, inference_geo: 'global', service_tier: 'standard' })).toEqual({ usd: opus });
    // Run in the United States only (the workspace's setting; the request did not ask): a tenth more, and still within the first figure.
    const us = costOf('claude-opus-5-5', 'claude-opus-5-5', { ...used, inference_geo: 'us' }) as { usd: number };
    expect(us.usd).toBeCloseTo(opus * 1.1, 12);
    // The most the service's limits allow, charged in full: exactly the first figure, not a cent more.
    const most = costOf('claude-opus-5-5', 'claude-opus-5-5', { input_tokens: 0, output_tokens: 128_000, cache_creation_input_tokens: WINDOW_TOKENS, cache_creation: { ephemeral_1h_input_tokens: WINDOW_TOKENS }, inference_geo: 'us' }) as { usd: number };
    expect(most.usd).toBeCloseTo(OPUS, 9);
    const mostQuick = costOf('claude-haiku-5-5', 'claude-haiku-5-5', { input_tokens: 0, output_tokens: 600, cache_creation_input_tokens: WINDOW_TOKENS, cache_creation: { ephemeral_1h_input_tokens: WINDOW_TOKENS }, inference_geo: 'us' }) as { usd: number };
    expect(mostQuick.usd).toBeCloseTo(of({ model: 'claude-haiku-5-5', max_tokens: 600, messages: [] }).limitsUsd, 9);
    // The quick model, a prompt of over 100,000 tokens: the higher prices for the whole request.
    expect(costOf('claude-haiku-5-5', 'claude-haiku-5-5', { ...used, input_tokens: 150_000 })).toEqual({ usd: (150_000 * 0.5 + 1000 * 2.5) / 1e6 });
    expect(costOf('claude-opus-5-5', 'claude-opus-5-5', { ...used, service_tier: 'priority' })).toEqual({ unknown: 'the service answered on its "priority" tier, which this runner has no price for' });
    expect(costOf('claude-opus-5-5', 'claude-opus-5-5', { ...used, server_tool_use: { web_search_requests: 1 } })).toEqual({ unknown: 'the service reported a tool it ran by itself, which this runner cannot price' });
    expect(costOf('claude-opus-5-5', 'claude-opus-5', used)).toEqual({ unknown: 'another model answered (claude-opus-5): its price is not worked out here' });
  });
});

describe('the budget: a ceiling, with what is in flight set aside', () => {
  it('a request that does not fit in what is left is refused; one in flight keeps its maximum; an unknown cost counts at its maximum for good', () => {
    const b = new Budget(10);
    const first = b.reserve(6, 'first');
    if ('refused' in first) throw new Error('refused');
    expect(b.leftUsd).toBe(4);
    // In flight: 6 set aside. A second request of 5 does not fit, though the first may turn out to cost cents.
    const second = b.reserve(5, 'second');
    expect(second).toMatchObject({ refused: true, why: 'It could cost up to $5.00, and $4.00 of the $10.00 limit is left (with $6.00 set aside for 1 request in flight).' });
    b.settle(first, 0.5, 'answered');
    expect([b.knownUsd, b.reservedUsd, b.leftUsd]).toEqual([0.5, 0, 9.5]);
    // Now it fits. Its cost is never learned: it goes on counting at 5.
    const third = b.reserve(5, 'third');
    if ('refused' in third) throw new Error('refused');
    b.settle(third, null, 'the answer broke off');
    expect([b.knownUsd, b.unknownAtMostUsd, b.unknownRequests, b.committedUsd, b.leftUsd]).toEqual([0.5, 5, 1, 5.5, 4.5]);
    expect('refused' in b.reserve(4.6, 'fourth')).toBe(true);
    expect('refused' in b.reserve(4.5, 'fifth')).toBe(false);
    expect(b.committedUsd).toBeLessThanOrEqual(b.limitUsd);
    expect(b.refusals.map((r) => r.label)).toEqual(['second', 'fourth']);
    expect(b.line()).toBe('known $0.500 + unknown at most $5.00 (1 request) + in flight at most $4.50 = at most $10.00 of the $10.00 limit');
    // A maximum that is no number is refused; a limit that is none is no limit to run with.
    expect('refused' in new Budget(10).reserve(NaN, 'x')).toBe(true);
    expect(() => new Budget(0)).toThrow(/needs a spending limit/);
  });

  it('whatever order answers come in, known + unknown + in flight never passes the limit', () => {
    const b = new Budget(7);
    let seed = 5;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed / 2147483648);
    const flying: ReturnType<Budget['reserve']>[] = [];
    for (let n = 0; n < 400; n++) {
      if (rand() < 0.6) {
        const r = b.reserve(rand() * 3, `r${n}`);
        if (!('refused' in r)) flying.push(r);
      } else if (flying.length) {
        const r = flying.splice(Math.floor(rand() * flying.length), 1)[0];
        if (!('refused' in r)) b.settle(r, rand() < 0.2 ? null : (r.max / 1e6) * rand(), 'x');
      }
      expect(b.committedUsd).toBeLessThanOrEqual(7);
    }
    expect(b.refusals.length).toBeGreaterThan(10);
    expect(b.entries.length).toBeGreaterThan(10);
  });
});

describe('the real client, asking through the meter, on a network that answers from a script', () => {
  const quick = (budget: Budget, net: ReturnType<typeof network>, maxRequests = 10, reserve?: 'limits' | 'contents') => {
    const m = meter(budget, net.inner, { maxRequests, label: () => 'test', ...(reserve ? { reserve } : {}) });
    return { m, ai: liveClaude({ apiKey: KEY, fetch: m.fetch, model: 'claude-opus-5-5' }) };
  };

  it('a request is set aside for before it leaves, and settled at what the service says it used', async () => {
    const budget = new Budget(5);
    const net = network(() => streamed('A table with a ball.', { in: 2000, out: 300 }));
    const { m, ai } = quick(budget, net);
    expect(await ai.thinkAloud!('Think it over.')).toBe('A table with a ball.');
    await m.idle();
    expect(net.calls).toHaveLength(1);
    // The key went to the network, in the header the service reads it from.
    expect(net.calls[0]).toMatchObject({ url: URL_, method: 'POST', key: KEY });
    const [e] = budget.entries;
    // Haiku: 2,000 in at $0.10 and 300 out at $0.50 a million.
    expect(e.usd).toBeCloseTo((2000 * 0.1 + 300 * 0.5) / 1e6, 9);
    // Set aside while it was in flight: the most the service's limits let a request to the quick model cost.
    expect(e.maxUsd).toBeCloseTo(((WINDOW_TOKENS * 1 + 600 * 2.5) * 1.1) / 1e6, 5);
    expect(e.detail).toMatchObject({ by: 'limits', limitsUsd: e.maxUsd });
    expect(e.detail!.contentsUsd).toBeLessThan(0.005);
    expect([e.tokensIn, e.tokensOut]).toEqual([2000, 300]);
    expect(budget.reservedUsd).toBe(0);
    // And the key is in nothing the budget keeps.
    expect(JSON.stringify([budget.entries, budget.refusals])).not.toContain(KEY);
  });

  it('the request the app makes for a game (the whole reply format, the room for a long answer) is set aside for in full, and its answer comes back through the meter; a run asks without the hand-over to another model, unless told to', async () => {
    const budget = new Budget(50);
    const reply = { kind: 'answer', message: 'Hello.', changes: [], operations: [], needCode: null, starter: null };
    const net = network(() => streamed(JSON.stringify(reply), { in: 30_000, out: 200 }, 'claude-opus-5-5'));
    const { m, ai } = quick(budget, net);
    const answer = await ai.respond({ request: 'say hello', context: {}, history: [] } as unknown as AIRequestBody);
    await m.idle();
    expect(answer).toMatchObject({ kind: 'answer', message: 'Hello.' });
    expect(net.calls).toHaveLength(1);
    const sent = JSON.parse(net.calls[0].body) as { model: string; max_tokens: number; fallbacks?: unknown; stream?: boolean };
    expect(sent).toMatchObject({ model: 'claude-opus-5-5', max_tokens: 128_000, stream: true });
    expect(sent.fallbacks).toBeUndefined();
    const [e] = budget.entries;
    // Set aside: the most the service's limits allow ($11.62). Beside it, the estimate by contents: the whole request
    // as tokens at $8 and 128,000 out at $20, a tenth more. Charged: what was used.
    const bytes = new TextEncoder().encode(net.calls[0].body).length;
    expect(e.maxUsd).toBeCloseTo(11.616, 5);
    expect(e.detail).toMatchObject({ by: 'limits', bytes, contentsTokens: bytes + ALLOWANCE_TOKENS });
    expect(e.detail!.contentsUsd).toBeCloseTo((((bytes + ALLOWANCE_TOKENS) * 8 + 128_000 * 20) * 1.1) / 1e6, 4);
    expect(e.detail!.contentsUsd).toBeGreaterThan(3.5);
    expect(e.detail!.contentsUsd).toBeLessThan(5.5);
    expect(e.usd).toBeCloseTo((30_000 * 4 + 200 * 20) / 1e6, 9);
    expect(bytes).toBeGreaterThan(30_000);
    // Everything the app's request holds is something the runner knows: nothing was refused.
    expect(budget.refusals).toEqual([]);
    // Told to let another model answer after a refusal (as the app does): the request says so, and more is set aside.
    const m2 = meter(budget, net.inner, { maxRequests: 10 });
    await liveClaude({ apiKey: KEY, fetch: m2.fetch, model: 'claude-opus-5-5', fallback: true }).respond({ request: 'say hello', context: {}, history: [] } as unknown as AIRequestBody);
    await m2.idle();
    expect(JSON.parse(net.calls[1].body)).toMatchObject({ fallbacks: 'default' });
    expect(budget.entries[1].maxUsd).toBeGreaterThan(e.maxUsd * 2);
  });

  it('a request that could pass the limit is never sent: the network is not reached', async () => {
    // A build's request to Opus can cost up to several dollars; fifty cents cannot cover it.
    const budget = new Budget(0.5);
    const net = network(() => streamed('{}', { in: 1, out: 1 }, 'claude-opus-5-5'));
    const { ai } = quick(budget, net);
    const body = { request: 'make a game', context: {}, history: [] } as unknown as AIRequestBody;
    await expect(ai.respond(body)).rejects.toThrow();
    expect(net.calls).toHaveLength(0);
    expect(budget.entries).toHaveLength(0);
    expect(budget.refusals).toHaveLength(1);
    expect(budget.refusals[0].why).toMatch(/It could cost up to \$\d+\.\d\d, and \$0\.50 of the \$0\.50 limit is left\./);
    expect(budget.committedUsd).toBe(0);
  });

  it('while one request is in flight, a second that would not fit beside it is refused, whatever the first will turn out to cost', async () => {
    const budget = new Budget(2);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const net = network(async () => {
      await gate;
      return streamed('ok', { in: 100, out: 10 });
    });
    const { m, ai } = quick(budget, net);
    // (A request to the quick model can cost up to $1.10 by the service's limits: one fits in two dollars, two do not.)
    const first = ai.thinkAloud!('one');
    await new Promise((r) => setTimeout(r, 20));
    expect(budget.reservedUsd).toBeGreaterThan(1.1);
    await expect(ai.thinkAloud!('two')).rejects.toThrow();
    expect(net.calls).toHaveLength(1);
    expect(budget.refusals[0].why).toMatch(/set aside for 1 request in flight/);
    release();
    await first;
    await m.idle();
    // The first cost a fraction of a cent: now a request fits again.
    expect(budget.knownUsd).toBeLessThan(0.0001);
    expect(await ai.thinkAloud!('three')).toBe('ok');
  });

  it('nothing is asked again by itself: an error from the service is one request, not charged', async () => {
    const budget = new Budget(50);
    const net = network(() => new Response(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }), { status: 529, headers: { 'content-type': 'application/json' } }));
    const { m, ai } = quick(budget, net);
    await expect(ai.thinkAloud!('x')).rejects.toThrow();
    await m.idle();
    // (The client would by itself ask up to twice more after such an answer; here it asks once.)
    expect(net.calls).toHaveLength(1);
    expect(budget.entries).toEqual([expect.objectContaining({ usd: 0, note: 'the service answered 529: a request that fails is not charged' })]);
  });

  it('the provider\'s own spending limit reached (the workspace\'s, set beside the runner\'s): the request is not charged, and nothing more is sent', async () => {
    const budget = new Budget(50);
    const net = network(() => new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'You have reached your specified workspace API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.' } }), { status: 400, headers: { 'content-type': 'application/json' } }));
    const { m, ai } = quick(budget, net);
    await expect(ai.thinkAloud!('x')).rejects.toThrow();
    await m.idle();
    expect(budget.entries).toEqual([expect.objectContaining({ usd: 0 })]);
    expect(m.tripped).toBe('Stopped: the provider\'s own spending limit has been reached (the service answered 400: "You have reached your specified workspace API usage limits. You will regain access on 2026-12-01 at 00:00 UTC."). Nothing more is sent.');
    await expect(ai.thinkAloud!('y')).rejects.toThrow();
    expect(net.calls).toHaveLength(1);
    // Any other answer of 400 (a reply format the model does not take, say) is not that, and the flow goes on.
    const other = quick(new Budget(50), network(() => new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'output_config.format: schema too complex' } }), { status: 400, headers: { 'content-type': 'application/json' } })));
    await expect(other.ai.thinkAloud!('x')).rejects.toThrow();
    expect(other.m.tripped).toBeNull();
  });

  it('the run has a most requests it may send, and past it nothing leaves', async () => {
    const budget = new Budget(50);
    const net = network(() => streamed('ok', { in: 10, out: 1 }));
    const { m, ai } = quick(budget, net, 3);
    for (let n = 0; n < 3; n++) await ai.thinkAloud!('x');
    await expect(ai.thinkAloud!('x')).rejects.toThrow();
    await m.idle();
    expect(net.calls).toHaveLength(3);
    expect(budget.refusals[0].why).toBe('The run has sent 3 requests, the most it may (3).');
  });

  it('an answer that breaks off before the service says what was used: unknown, and counted at its maximum', async () => {
    const budget = new Budget(50);
    const net = network(() => streamed('A tab', { in: 2000, out: 0 }, 'claude-haiku-5-5', false));
    const { m, ai } = quick(budget, net);
    await ai.thinkAloud!('x').catch(() => undefined);
    await m.idle();
    const [e] = budget.entries;
    expect(e.usd).toBeNull();
    expect(e.note).toBe('the answer broke off before the service said what was used');
    expect(budget.unknownAtMostUsd).toBe(e.maxUsd);
    expect(budget.knownUsd).toBe(0);
    expect(budget.committedUsd).toBe(e.maxUsd);
  });

  it('the service counting more tokens into a request than the estimate by contents allowed: a run that set the hard figure aside says so and goes on; one that set the estimate aside stops', async () => {
    // A request of a hundred bytes, and the "service" says it counted 50,000 tokens in.
    const answer = () => streamed('ok', { in: 50_000, out: 10 });
    const hard = quick(new Budget(50), network(answer));
    await hard.ai.thinkAloud!('x');
    await hard.m.idle();
    expect(hard.m.tripped).toBeNull();
    expect(await hard.ai.thinkAloud!('y')).toBe('ok');
    const budget = new Budget(50);
    const net = network(answer);
    const soft = quick(budget, net, 10, 'contents');
    await soft.ai.thinkAloud!('x');
    await soft.m.idle();
    const [e] = budget.entries;
    expect(e.detail).toMatchObject({ by: 'contents' });
    expect(e.maxUsd).toBeLessThan(0.005);
    expect(e.note).toMatch(/the service counted 50,000 tokens in, more than the estimate by contents allowed \(4,\d{3}\) \(above what was set aside for it before it was sent: that figure was wrong\)/);
    expect(soft.m.tripped).toMatch(/^Stopped: the service counted 50,000 tokens in, more than the estimate by contents allowed/);
    await expect(soft.ai.thinkAloud!('y')).rejects.toThrow();
    expect(budget.refusals[0].why).toMatch(/^Stopped: the service counted 50,000 tokens in, .* The run set that estimate aside, so nothing more is sent\.$/);
    expect(net.calls).toHaveLength(1);
  });

  it('another model answering in the one asked for: its price is not guessed', async () => {
    const budget = new Budget(50);
    const net = network(() => streamed('ok', { in: 2000, out: 300 }, 'claude-opus-4-8'));
    const { m, ai } = quick(budget, net);
    await ai.thinkAloud!('x');
    await m.idle();
    expect(budget.entries[0]).toMatchObject({ usd: null, note: 'another model answered (claude-opus-4-8): its price is not worked out here' });
  });

  it('no connection at all: whether it was charged is not known, and it counts at its maximum', async () => {
    const budget = new Budget(50);
    const net = network(() => {
      throw new TypeError('fetch failed');
    });
    const { m, ai } = quick(budget, net);
    await expect(ai.thinkAloud!('x')).rejects.toThrow();
    await m.idle();
    expect(net.calls).toHaveLength(1);
    expect(budget.entries[0].usd).toBeNull();
    expect(budget.entries[0].note).toMatch(/no answer came back \(fetch failed\); whether it was charged is not known/);
  });

  it('only a request for an answer is let through: anything else the runner does not know the price of is not sent', async () => {
    const budget = new Budget(50);
    const net = network(() => new Response('{}'));
    const m = meter(budget, net.inner, { maxRequests: 10 });
    await expect(m.fetch('https://api.anthropic.com/v1/models', { method: 'GET' })).rejects.toBeInstanceOf(BudgetRefused);
    await expect(m.fetch('https://api.anthropic.com/v1/messages/batches', { method: 'POST', body: '{}' })).rejects.toBeInstanceOf(BudgetRefused);
    await expect(m.fetch(URL_, { method: 'POST', body: JSON.stringify({ model: 'who-knows', max_tokens: 5 }) })).rejects.toThrow(/No price is known here for the model "who-knows"/);
    // A request for an answer that asks for something the runner has no price for: a tool the service runs; a feature named in a header.
    const ask = { model: 'claude-opus-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] };
    await expect(m.fetch(URL_, { method: 'POST', body: JSON.stringify({ ...ask, tools: [{ type: 'web_search_20260209', name: 'web_search' }] }) })).rejects.toThrow(/a tool the service runs by itself/);
    await expect(m.fetch(URL_, { method: 'POST', headers: { 'anthropic-beta': 'some-feature-2026-01-01' }, body: JSON.stringify(ask) })).rejects.toThrow(/early-access feature this runner has no price for \("some-feature-2026-01-01"\)/);
    expect(net.calls).toHaveLength(0);
    expect(budget.refusals).toHaveLength(5);
    expect(budget.committedUsd).toBe(0);
  });

  it('the key goes to the service\'s own address and nowhere else, whatever the environment names', async () => {
    const was = process.env.ANTHROPIC_BASE_URL;
    process.env.ANTHROPIC_BASE_URL = 'https://elsewhere.example';
    try {
      const net = network(() => streamed('ok', { in: 10, out: 1 }));
      const { m, ai } = quick(new Budget(5), net);
      await ai.thinkAloud!('x');
      await m.idle();
      expect(net.calls.map((c) => [c.url, c.key])).toEqual([[URL_, KEY]]);
    } finally {
      if (was === undefined) delete process.env.ANTHROPIC_BASE_URL;
      else process.env.ANTHROPIC_BASE_URL = was;
    }
  });

  it('many requests started at the same moment: each is set aside for before it leaves, so only as many leave as the limit covers at their most, and the rest never reach the network', async () => {
    // Five requests to the quick model in one go, each up to $1.10 by the service's limits; $2.50 covers two.
    const budget = new Budget(2.5);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let most = 0;
    const net = network(async () => {
      most = Math.max(most, budget.committedUsd);
      await gate;
      return streamed('ok', { in: 100, out: 10 });
    });
    const { m, ai } = quick(budget, net);
    const all = Promise.allSettled([1, 2, 3, 4, 5].map((n) => ai.thinkAloud!(`request ${n}`)));
    await new Promise((r) => setTimeout(r, 30));
    // While all five are "in the air": two reached the network, three were refused, and what is set aside is within the limit.
    expect(net.calls).toHaveLength(2);
    expect(budget.refusals).toHaveLength(3);
    expect(budget.reservedUsd).toBeCloseTo(2 * 1.10165, 5);
    expect(budget.committedUsd).toBeLessThanOrEqual(2.5);
    for (const r of budget.refusals) expect(r.why).toMatch(/set aside for 2 requests in flight/);
    release();
    const settled = await all;
    await m.idle();
    expect(settled.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'rejected', 'rejected']);
    expect(net.calls).toHaveLength(2);
    expect(most).toBeLessThanOrEqual(2.5);
    expect(budget.committedUsd).toBeLessThan(0.001);
  });

  it('a request given up by us while the service is answering is still charged by the service: it counts at what was set aside for it', async () => {
    const budget = new Budget(50);
    const net = network((_n, _body) => new Promise<Response>(() => undefined));
    const inner = ((input: unknown, init?: RequestInit) => Promise.race([net.inner(input as string, init), new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError'))))])) as typeof fetch;
    const m = meter(budget, inner, { maxRequests: 10, label: () => 'test' });
    const ai = liveClaude({ apiKey: KEY, fetch: m.fetch, model: 'claude-opus-5-5' });
    const stop = new AbortController();
    const asked = ai.thinkAloud!('x', stop.signal);
    await new Promise((r) => setTimeout(r, 20));
    expect(budget.reservedUsd).toBeGreaterThan(1.1);
    stop.abort();
    await expect(asked).rejects.toThrow();
    await m.idle();
    expect(budget.entries).toHaveLength(1);
    expect(budget.entries[0]).toMatchObject({ usd: null });
    expect(budget.unknownAtMostUsd).toBeCloseTo(1.10165, 5);
    expect(budget.reservedUsd).toBe(0);
  });

  it('the real network cannot be opened from inside the test runner', () => {
    expect(() => realFetch()).toThrow(/makes no request from inside the test runner/);
  });

  it('no test starts the command that makes a real run', () => {
    const tests = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? tests(`${dir}/${f.name}`) : /\.test\.tsx?$/.test(f.name) ? [`${dir}/${f.name}`] : []));
    const naming = tests('src').filter((f) => /live\/cli|evaluate-live/.test(readFileSync(f, 'utf8').replace(/naming = tests[^\n]*\n/, '')));
    expect(naming).toEqual([]);
  });
});

describe('the check before a run: what the service itself says of the models, with no model run', () => {
  const says = (about: (id: string) => Response) => {
    const calls: { url: string; method: string; key: string | null }[] = [];
    const inner = (async (input: unknown, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET', key: new Headers(init?.headers).get('x-api-key') });
      return about(String(input).split('/').pop()!);
    }) as typeof fetch;
    return { inner, calls };
  };
  const model = (id: string, takes: number | null, writes = 128_000) => new Response(JSON.stringify({ type: 'model', id, display_name: id, created_at: '2026-01-01T00:00:00Z', max_input_tokens: takes, max_tokens: writes }), { status: 200, headers: { 'content-type': 'application/json' } });
  const error = (status: number, type: string) => new Response(JSON.stringify({ type: 'error', error: { type, message: 'no' } }), { status, headers: { 'content-type': 'application/json' } });

  it('the key accepted, the models usable, and no more taken in than the limit was worked out on: the run may start', async () => {
    const net = says((id) => model(id, 1_000_000));
    const r = await preflight({ apiKey: KEY, inner: net.inner, models: ['claude-opus-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'] });
    expect(r.ok).toBe(true);
    expect(r.lines).toEqual([
      'Claude Opus 5.5: the key is accepted and may use it. The service says it takes in at most 1,000,000 tokens and writes at most 128,000: no more than the spending limit was worked out on (1,000,000).',
      'Claude Haiku 5.5: the key is accepted and may use it. The service says it takes in at most 1,000,000 tokens and writes at most 128,000: no more than the spending limit was worked out on (1,000,000).',
    ]);
    // One question for each model, to the service's own address, by GET: nothing that asks a model for an answer.
    expect(net.calls).toEqual([
      { url: 'https://api.anthropic.com/v1/models/claude-opus-5-5', method: 'GET', key: KEY },
      { url: 'https://api.anthropic.com/v1/models/claude-haiku-5-5', method: 'GET', key: KEY },
    ]);
    expect(r.asked).toBe(2);
    expect(JSON.stringify(r)).not.toContain(KEY);
  });

  it('the service naming more than the limit was worked out on, or not saying: the limit would not be a ceiling, and the run does not start', async () => {
    const more = await preflight({ apiKey: KEY, inner: says((id) => model(id, id === 'claude-opus-5-5' ? 2_000_000 : 1_000_000)).inner, models: ['claude-opus-5-5', 'claude-haiku-5-5'] });
    expect(more.ok).toBe(false);
    expect(more.lines[0]).toBe('Claude Opus 5.5: the service says it takes in up to 2,000,000 tokens. The spending limit was worked out on 1,000,000: it would not be a ceiling.');
    const silent = await preflight({ apiKey: KEY, inner: says((id) => model(id, null)).inner, models: ['claude-opus-5-5'] });
    expect(silent.ok).toBe(false);
    expect(silent.lines[0]).toMatch(/the service did not say how many tokens the model takes in/);
    // A model that takes less is within it.
    expect((await preflight({ apiKey: KEY, inner: says((id) => model(id, 200_000)).inner, models: ['claude-opus-5-5'] })).ok).toBe(true);
  });

  it('a key not accepted, a model the key may not use, a service not reached: said, and the run does not start; the key is in none of it', async () => {
    const refused = await preflight({ apiKey: KEY, inner: says(() => error(401, 'authentication_error')).inner, models: ['claude-opus-5-5'] });
    expect(refused).toMatchObject({ ok: false, lines: ['Claude Opus 5.5: the service did not accept the key (401).'] });
    const barred = await preflight({ apiKey: KEY, inner: says(() => error(404, 'not_found_error')).inner, models: ['claude-opus-5-5'] });
    expect(barred.lines).toEqual(['Claude Opus 5.5: the key was accepted, but it may not use this model, or the service does not know it (404).']);
    const down = await preflight({
      apiKey: KEY,
      inner: (() => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
      models: ['claude-opus-5-5'],
    });
    expect(down.ok).toBe(false);
    expect(down.lines[0]).toMatch(/the service could not be reached/);
    for (const r of [refused, barred, down]) expect(JSON.stringify(r)).not.toContain(KEY);
  });
});

// ------------------------------------------------------------------------------------------------ a whole run

/**
 * A connection that answers the two edits by hand, and "costs" through the metered network like the real one: each
 * answer is asked for by a request of the real shape, and the "service" says what was used.
 */
/** (A request of about the size the app's own is: its instructions alone are well over a hundred thousand bytes.) */
const SYSTEM_BYTES = 150_000;
function scripted(metered: typeof fetch, model: string): AIProvider {
  let asked = 0;
  return {
    async respond(body) {
      asked++;
      const res = await metered(URL_, { method: 'POST', headers: { 'x-api-key': KEY }, body: JSON.stringify({ model, max_tokens: 128_000, system: JSON.stringify(body.context).slice(0, SYSTEM_BYTES).padEnd(SYSTEM_BYTES), messages: [{ role: 'user', content: body.request }] }) });
      await res.text();
      const library = (body.context as { library: { id: string; name: string }[] }).library;
      const id = (name: string) => library.find((d) => d.name === name)!.id;
      const set = (name: string, component: string, field: string, value: unknown) => ({ op: 'set_component_field', target: 'definition', id: id(name), component, field, valueJson: JSON.stringify(value) });
      const operations = /coin/.test(body.request) ? [set('Coin', 'Sprite', 'color', '#ffcc00')] : [set('Bridge', 'Collider', 'isTrigger', false)];
      return { kind: 'preview', message: /coin/.test(body.request) ? 'The coin is gold now.' : 'The bridge is solid now.', changes: ['done'], operations, needCode: null, starter: null } as unknown as AIResponse;
    },
  };
}
/** The "service": the first request says what it used; from `silentFrom` on, its answers say nothing of it. */
const service = (silentFrom = Infinity, tokensIn = 60_000) => network((n) => new Response(JSON.stringify(n >= silentFrom ? { id: 'msg', content: [] } : { id: 'msg', model: 'claude-opus-5-5', content: [], usage: { input_tokens: tokensIn, output_tokens: 9_000, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 0 } }), { status: 200, headers: { 'content-type': 'application/json' } }));
const plan = (limitUsd: number, caseIds = ['edits'], fallback = false, reserve: LivePlan['reserve'] = 'limits'): LivePlan => ({ caseIds, model: 'claude-opus-5-5', limitUsd, maxRequests: 40, requestMinutes: 25, fallback, reserve });

describe('a whole run, on a connection that answers by hand', () => {
  it('before anything is sent, the plan says what will be done, at what prices, which figure is set aside and what it rests on', () => {
    const nine = ['platformer', 'falling-blocks', 'shooter', 'chess', 'tactics', 'city', 'pinball', 'cards-en', 'cards-is'];
    const text = planText(plan(35, nine));
    expect(text).toMatch(/Live evaluation: 9 cases, 10 requests by a person's count/);
    expect(text).toMatch(/Model: Claude Opus 5\.5 \(claude-opus-5-5\)\. Prices used, US\$ per million tokens: 4 in, 20 out, 0\.2 read from cache/);
    expect(text).toMatch(/a tenth more on everything where a workspace is set to run in the United States only/);
    expect(text).toMatch(/Spending limit: \$35\.00\./);
    expect(text).toMatch(/A request whose figure does not fit in what is left is not sent, and the run stops there/);
    // The two figures, apart: the hard one, and the estimate with what it rests on.
    expect(text).toMatch(/1\. By the service's own limits: \$11\.62 for a request to Claude Opus 5\.5, whatever is in it: at most 1,000,000 tokens in/);
    expect(text).toMatch(/2\. By the request's contents, an estimate: about \$5\.1\d for a request of the size the app makes for a new game/);
    expect(text).toMatch(/It rests on two things that cannot be checked from outside: that a token is never less than a byte .*, and that what the service adds fits the allowance/);
    expect(text).toMatch(/This run sets aside figure 1\. The limit is a ceiling by the service's published limits and these prices\./);
    expect(text).toMatch(/So the run stops when less than about \$11\.62 of the limit is left: with this limit, after about \$23\.38 really spent\. \(The quick model's few lines before a build: \$1\.10 set aside while they are in flight\.\)/);
    expect(text).toMatch(/The service is not let hand a refused request to another model \(the app lets it\)/);
    // What no arithmetic here can check is said, and the surest ceiling named.
    expect(text).toMatch(/What every figure still rests on, and no arithmetic here can check: that the prices above are the service's; that a request it turns away is not charged \(its billing page says so\); and that what it reports as used is what it charges\./);
    expect(text).toMatch(/a key of a workspace with a monthly spend limit of the same amount, or prepaid credit with automatic top-up off/);
    expect(text).toMatch(/cases the limit does not reach are reported as not run/);
    expect(text).toMatch(/Nothing is asked twice by the runner/);
    // Told to set the estimate aside: more of the limit can be spent, and the plan says it is not a guarantee, and by how much it can be passed.
    const soft = planText(plan(35, nine, false, 'contents'));
    expect(soft).toMatch(/This run sets aside figure 2, the estimate \(asked for\)\. THE LIMIT IS THEN KEPT BY AN ESTIMATE, NOT GUARANTEED\./);
    expect(soft).toMatch(/the run can pass the limit by at most \$6\.4\d for each request then in flight/);
    expect(soft).toMatch(/less than about \$5\.1\d of the limit is left: with this limit, after about \$29\.8\d really spent/);
    // With the hand-over to another model: the same again is set aside, and the plan says on what assumption.
    const withIt = planText(plan(35, ['pinball'], true));
    expect(withIt).toMatch(/taking it that no dearer model answers after a refusal \(an assumption\)/);
    expect(withIt).toMatch(/and by the assumption about the other model below/);
    expect(withIt).toMatch(/less than about \$26\.14 of the limit is left/);
  });

  it('both edits asked, applied and judged; every request charged at what the service said; a recording kept that can be played again; the key in no file and no line', async () => {
    const net = service();
    const files = new Map<string, string>();
    const said: string[] = [];
    const r = await runLive(plan(35), { inner: net.inner, connect: (metered) => scripted(metered, 'claude-opus-5-5') }, registry, { write: (name, text) => void files.set(name, text), say: (line) => void said.push(line) });
    expect(r.cases).toHaveLength(1);
    const report = r.cases[0].report!;
    expect(r.cases[0].requests.map((q) => q.now)).toEqual(['applied', 'applied']);
    expect(report.layers.built).toBe('pass');
    expect(report.checks.filter((c) => c.layer === 'plays').map((c) => [c.what, c.verdict])).toEqual([
      ['The coin is gold, and nothing else was changed for it', 'pass'],
      ['The bridge holds the player up', 'pass'],
    ]);
    expect(report.outcome).toBe('success');
    // Two requests, each 60,000 tokens in at $4, 40,000 from the cache at $0.20 and 9,000 out at $20 a million.
    const each = (60_000 * 4 + 40_000 * 0.2 + 9_000 * 20) / 1e6;
    expect(r.requestsSent).toBe(2);
    expect(r.budget.knownUsd).toBeCloseTo(each * 2, 6);
    expect(r.budget.unknownRequests).toBe(0);
    expect(report.spent).toMatchObject({ requests: 2, retries: 0, usd: Math.round(each * 2 * 1000) / 1000, tokensIn: 200_000, tokensOut: 18_000, model: 'claude-opus-5-5' });
    // The recording is a "Save with history" file: it reads as one, with both requests.
    expect([...files.keys()]).toEqual(['edits.with-history.pxlproj.json', 'report.md', 'spending.json']);
    // What was spent, request by request, as a file a program can read: both figures and what was charged.
    const spending = JSON.parse(files.get('spending.json')!) as { limitUsd: number; setAside: string; knownUsd: number; atMostUsd: number; requests: { usd: number; maxUsd: number }[] };
    expect(spending).toMatchObject({ limitUsd: 35, setAside: 'limits', unknownRequests: 0, notSent: [] });
    expect(spending.requests.map((q) => q.maxUsd)).toEqual([11.616, 11.616]);
    expect(spending.knownUsd).toBeCloseTo(each * 2, 6);
    expect(readRecording('edits', files.get('edits.with-history.pxlproj.json')!).requests.map((q) => q.request)).toEqual(['make the coin gold', 'the player falls through the bridge']);
    // The key reached the network with every request, and is in nothing that was written or said.
    expect(net.calls.map((c) => c.key)).toEqual([KEY, KEY]);
    for (const text of [...files.values(), ...said, JSON.stringify(r.budget.entries), r.text]) {
      expect(text).not.toContain(KEY);
      expect(holdsAKey(text)).toBe(false);
    }
    expect(r.text).toMatch(/- Set aside for each request: \*\*the most the service's own limits let it cost\*\*\. The limit is a ceiling by those limits and the prices used; no estimate of what a request holds is relied on\./);
    expect(r.text).toMatch(/- Spent, by the service's own count of what was used: \$0\.856 over 2 requests answered\./);
    // The estimate is reported beside the hard figure, and what was seen of it.
    expect(r.text).toMatch(/- The estimate by contents held for all 2 requests the service counted: never more tokens in than the estimate allowed \(the most: 100,000 tokens for a request of 15\d,\d{3} bytes\)\. That is what was seen, not a proof\./);
    expect(r.text).toMatch(/\| edits: "make the coin gold" #1 \| \*\*\$11\.62\*\* \| \$3\.50 \| \$0\.428 \| 15\d,\d{3} \| 100,000 \| 9,000 \|/);
    expect(r.text).toMatch(/- Not known: nothing\. Every request sent reported what it used\./);
    expect(r.text).toMatch(/- In all, at most \$0\.86: within the limit\./);
  }, 120_000);

  it('a cost that is not known is said, counted at its maximum, and stops the run when the limit could no longer cover a request: the case is cut short, the next is not run', async () => {
    // The first answer does not say what was used. What was set aside for it ($11.62) stays counted; $20 cannot cover a second.
    const net = service(1);
    const r = await runLive(plan(20, ['edits', 'tactics']), { inner: net.inner, connect: (metered) => scripted(metered, 'claude-opus-5-5') }, registry);
    expect(net.calls).toHaveLength(1);
    expect(r.budget.unknownRequests).toBe(1);
    expect(r.budget.knownUsd).toBe(0);
    expect(r.budget.committedUsd).toBeLessThanOrEqual(20);
    expect(r.budget.refusals).toHaveLength(1);
    const edits = r.cases[0];
    expect(edits.requests.map((q) => q.now)).toEqual(['applied', 'error']);
    expect(edits.stopped).toMatch(/Stopped at the spending limit: a request was not sent\. It could cost up to \$11\.62, and \$8\.38 of the \$20\.00 limit is left\./);
    // Judged as far as it got: the coin; the bridge was never asked for, so it is not judged (and not failed).
    const plays = edits.report!.checks.filter((c) => c.layer === 'plays').map((c) => [c.what, c.verdict]);
    expect(plays).toEqual([
      ['The coin is gold, and nothing else was changed for it', 'pass'],
      ['The bridge holds the player up', 'not judged'],
    ]);
    expect(edits.report!.layers.built).toBe('fail');
    expect(edits.report!.spent).toMatchObject({ usd: null, unknownRequests: 1 });
    expect(r.notRun).toEqual([{ id: 'tactics', why: 'The run had stopped at the spending limit.' }]);
    expect(r.text).toMatch(/\*\*Not known: 1 request, at most \$11\.62\.\*\* Each counted against the limit at what was set aside for it/);
    expect(r.text).toMatch(/## Not run\n\n- 11\. A turn-based tactics skirmish: The run had stopped at the spending limit\./);
    expect(r.text).toMatch(/## Cut short\n\n- 16\. Two edits to a given game: Stopped at the spending limit/);
    expect(r.text).toMatch(/\| at most \$11\.62 unknown \(1 request\) \|/);
  }, 120_000);

  it('while a run lasts, nothing reaches the network but through the meter', async () => {
    const net = service();
    const stray: string[] = [];
    const before = globalThis.fetch;
    const r = await runLive(
      plan(35),
      {
        inner: net.inner,
        connect: (metered) => {
          const ai = scripted(metered, 'claude-opus-5-5');
          return {
            async respond(body, signal, trace, draft) {
              // (Something in the flow reaching for the network by itself.)
              await fetch('https://example.com/elsewhere').catch((e: Error) => void stray.push(e.message));
              return ai.respond(body, signal, trace, draft);
            },
          };
        },
      },
      registry,
    );
    expect(stray).toEqual(['A live run makes no request but through its meter.', 'A live run makes no request but through its meter.']);
    expect(net.calls.map((c) => c.url)).toEqual([URL_, URL_]);
    expect(r.requestsSent).toBe(2);
    // And the network is as it was once the run is over.
    expect(globalThis.fetch).toBe(before);
  }, 120_000);

  it('a run told to set the estimate aside stops when the service counts more than the estimate allowed: the case is cut short, the next is not run, and the report says the limit was kept by an estimate', async () => {
    // (The made-up "service" counts 240,000 tokens into requests of 150,000 bytes.)
    const net = service(Infinity, 200_000);
    const r = await runLive(plan(35, ['edits', 'tactics'], false, 'contents'), { inner: net.inner, connect: (metered) => scripted(metered, 'claude-opus-5-5') }, registry);
    expect(net.calls).toHaveLength(1);
    expect(r.cases[0].requests.map((q) => q.now)).toEqual(['applied', 'error']);
    expect(r.cases[0].stopped).toMatch(/^A request was not sent\. Stopped: the service counted 240,000 tokens in, more than the estimate by contents allowed \(15\d,\d{3}\)/);
    expect(r.notRun).toEqual([{ id: 'tactics', why: expect.stringMatching(/^The run had stopped\. Stopped: the service counted 240,000 tokens in, more than the estimate by contents allowed/) }]);
    expect(r.text).toMatch(/- Set aside for each request: \*\*the estimate by its contents\*\* \(asked for\)\. The limit was kept by an estimate, not guaranteed\./);
    expect(r.text).toMatch(/\*\*The estimate by contents was wrong for 1 of 1 request\*\*: the service counted more tokens in than it allowed\. The run stopped there\./);
    expect(r.text).toMatch(/\| \$11\.62 \| \*\*\$3\.50\*\* \| \$0\.988 \|/);
  }, 120_000);

  it('the report and the spending are kept after every case, so a run that is interrupted leaves its record', async () => {
    const net = service();
    const kept: string[] = [];
    let afterFirst = '';
    await runLive(plan(35, ['edits', 'edits']), { inner: net.inner, connect: (metered) => scripted(metered, 'claude-opus-5-5') }, registry, {
      write: (name, text) => {
        kept.push(name);
        if (name === 'report.md' && !afterFirst) afterFirst = text;
      },
    });
    // After the first case, before the second is asked: its recording, the report so far and the spending so far.
    expect(kept.slice(0, 3)).toEqual(['edits.with-history.pxlproj.json', 'report.md', 'spending.json']);
    expect(afterFirst).toMatch(/Spent, by the service's own count of what was used: \$0\.856 over 2 requests answered\./);
    expect(kept.filter((n) => n === 'report.md').length).toBeGreaterThanOrEqual(2);
  }, 120_000);

  it('a limit that cannot cover a case\'s first request: nothing is sent, nothing is judged, the case is not run', async () => {
    const net = service();
    const r = await runLive(plan(1), { inner: net.inner, connect: (metered) => scripted(metered, 'claude-opus-5-5') }, registry);
    expect(net.calls).toHaveLength(0);
    expect(r.cases[0].report).toBeNull();
    expect(r.notRun[0]).toMatchObject({ id: 'edits' });
    expect(r.budget.committedUsd).toBe(0);
  }, 120_000);

  // EVAL_LIVE_SAMPLE=<file>: the report of a made-up run, to show its form (docs/evaluation/sample-live-report.md).
  it.runIf(!!process.env.EVAL_LIVE_SAMPLE)('the report\'s form, written out from a made-up run', async () => {
    const net = service(2);
    const r = await runLive(plan(20, ['edits', 'tactics']), { inner: net.inner, connect: (metered) => scripted(metered, 'claude-opus-5-5') }, registry);
    writeFileSync(
      process.env.EVAL_LIVE_SAMPLE!,
      `> This is a sample of the report's form only. It was made in a test, on a connection that answers by hand and a\n> "service" that makes up what was used. No model was asked and nothing was spent. The second request was made to\n> say nothing of what it used, to show how an unknown cost is reported.\n\n${r.text.replace(/took [\d.]+ ms and the worst [\d.]+ ms/g, 'took under 2 ms and the worst under 16 ms').replace(/\| \d+ s \|/g, '| 1 s |')}`,
    );
    expect(r.budget.unknownRequests).toBe(1);
  }, 120_000);
});
