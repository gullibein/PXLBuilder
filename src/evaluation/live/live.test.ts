/**
 * V1.5b: the live runner's spending controls, proven without a model (docs/engine-architecture-proposal.md §35).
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
import { ALLOWANCE_TOKENS, BudgetRefused, maxCostOf, meter } from './meter';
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
  it('every byte taken as a token at the dearest input price, the whole room for the answer at the output price, and the same again where another model may answer', () => {
    const body = JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 128_000, fallbacks: 'default', system: [{ type: 'text', text: 'x'.repeat(100_000), cache_control: { type: 'ephemeral', ttl: '1h' } }], messages: [] });
    const bytes = new TextEncoder().encode(body).length;
    const max = maxCostOf(body);
    if ('unknown' in max) throw new Error(max.unknown);
    const tokens = bytes + ALLOWANCE_TOKENS;
    // Opus 5.5: $4 in (twice that written to the one-hour cache), $20 out; a fallback at $5 (twice) and $25.
    expect(max.usd).toBeCloseTo((tokens * 8 + 128_000 * 20) / 1e6 + (tokens * 10 + 128_000 * 25) / 1e6, 9);
    expect(max.usd).toBeGreaterThan(7.6);
    expect(max.how).toMatch(/at most 10[45],\d{3} tokens in .* at \$8\.00 a million, at most 128,000 out at \$20\.00, and the same again at \$10\.00 and \$25\.00 should another model answer/);
    // Without the fallback and the cache: the plain prices. Fast: twice.
    const plain = { model: 'claude-opus-5-5', max_tokens: 1000, messages: [{ role: 'user', content: 'hi' }] };
    const p = maxCostOf(JSON.stringify(plain));
    const f = maxCostOf(JSON.stringify({ ...plain, speed: 'fast' }));
    if ('unknown' in p || 'unknown' in f) throw new Error('unknown');
    expect(p.usd).toBeCloseTo(((new TextEncoder().encode(JSON.stringify(plain)).length + ALLOWANCE_TOKENS) * 4 + 1000 * 20) / 1e6, 9);
    expect(f.usd).toBeGreaterThan(p.usd * 1.9);
    // The bound holds against a real answer's count: 250,000 bytes of English are far fewer tokens than bytes.
    expect(p.usd).toBeGreaterThan((ALLOWANCE_TOKENS * 4) / 1e6);
  });

  it('a request whose maximum cannot be worked out has none: an unknown model, no limit on the answer, a body that cannot be read', () => {
    expect(maxCostOf(JSON.stringify({ model: 'some-new-model', max_tokens: 100 }))).toEqual({ unknown: 'No price is known here for the model "some-new-model".' });
    expect(maxCostOf(JSON.stringify({ model: 'claude-opus-5-5' }))).toEqual({ unknown: 'The request sets no limit on the length of the answer.' });
    expect(maxCostOf('not json')).toEqual({ unknown: 'The request is not one this runner can read.' });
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
  const quick = (budget: Budget, net: ReturnType<typeof network>, maxRequests = 10) => {
    const m = meter(budget, net.inner, { maxRequests, label: () => 'test' });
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
    expect(e.maxUsd).toBeGreaterThan(e.usd!);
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
    // Set aside: the whole request as tokens at $8 and 128,000 out at $20. Charged: what was used.
    const bytes = new TextEncoder().encode(net.calls[0].body).length;
    expect(e.maxUsd).toBeCloseTo(((bytes + ALLOWANCE_TOKENS) * 8 + 128_000 * 20) / 1e6, 4);
    expect(e.maxUsd).toBeGreaterThan(3);
    expect(e.maxUsd).toBeLessThan(5);
    expect(e.usd).toBeCloseTo((30_000 * 4 + 200 * 20) / 1e6, 9);
    // The bound held with room to spare: the request has several times as many bytes as the service counted tokens.
    expect(bytes).toBeGreaterThan(30_000);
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
    const budget = new Budget(0.005);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const net = network(async () => {
      await gate;
      return streamed('ok', { in: 100, out: 10 });
    });
    const { m, ai } = quick(budget, net);
    // (A quick-model request of this size can cost up to about a third of a cent: one fits in half a cent, two do not.)
    const first = ai.thinkAloud!('one');
    await new Promise((r) => setTimeout(r, 20));
    expect(budget.reservedUsd).toBeGreaterThan(0.003);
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
    expect(budget.entries).toEqual([expect.objectContaining({ usd: 0, note: 'the service answered 529: not charged' })]);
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
    expect(net.calls).toHaveLength(0);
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

// ------------------------------------------------------------------------------------------------ a whole run

/**
 * A connection that answers the two edits by hand, and "costs" through the metered network like the real one: each
 * answer is asked for by a request of the real shape, and the "service" says what was used.
 */
function scripted(metered: typeof fetch, model: string): AIProvider {
  let asked = 0;
  return {
    async respond(body) {
      asked++;
      const res = await metered(URL_, { method: 'POST', headers: { 'x-api-key': KEY }, body: JSON.stringify({ model, max_tokens: 128_000, messages: [{ role: 'user', content: body.request }] }) });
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
const service = (silentFrom = Infinity) => network((n) => new Response(JSON.stringify(n >= silentFrom ? { id: 'msg', content: [] } : { id: 'msg', model: 'claude-opus-5-5', content: [], usage: { input_tokens: 60_000, output_tokens: 9_000, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 0 } }), { status: 200, headers: { 'content-type': 'application/json' } }));
const plan = (limitUsd: number, caseIds = ['edits'], fallback = false): LivePlan => ({ caseIds, model: 'claude-opus-5-5', limitUsd, maxRequests: 40, requestMinutes: 25, fallback });

describe('a whole run, on a connection that answers by hand', () => {
  it('before anything is sent, the plan says what will be done, at what prices, and what the limit guarantees', () => {
    const text = planText(plan(35, ['platformer', 'falling-blocks', 'shooter', 'chess', 'tactics', 'city', 'pinball', 'cards-en', 'cards-is']));
    expect(text).toMatch(/Live evaluation: 9 cases, 10 requests by a person's count/);
    expect(text).toMatch(/Model: Claude Opus 5\.5 \(claude-opus-5-5\)\. Prices used, US\$ per million tokens: 4 in, 20 out, 0\.2 read from cache/);
    expect(text).toMatch(/Spending limit: \$35\.00\. It is a ceiling, not an estimate/);
    expect(text).toMatch(/a request that does not fit in what is left is not sent, and the run stops there/);
    // Without the hand-over to another model: a request of the app's size can cost up to about $4.70.
    expect(text).toMatch(/so the run stops when less than about \$4\.\d\d of the limit is left: with this limit, after about \$30\.\d\d really spent/);
    expect(text).toMatch(/the service is not let hand a refused request to another model \(the app lets it\)/);
    // With it: more than twice as much has to be set aside, and the plan says on what assumption.
    const withIt = planText(plan(35, ['pinball'], true));
    expect(withIt).toMatch(/taking it that no dearer model answers after a refusal \(an assumption\)/);
    expect(withIt).toMatch(/less than about \$10\.\d\d of the limit is left/);
    expect(text).toMatch(/Nothing is asked twice by the runner/);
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
    expect([...files.keys()]).toEqual(['edits.with-history.pxlproj.json', 'report.md']);
    expect(readRecording('edits', files.get('edits.with-history.pxlproj.json')!).requests.map((q) => q.request)).toEqual(['make the coin gold', 'the player falls through the bridge']);
    // The key reached the network with every request, and is in nothing that was written or said.
    expect(net.calls.map((c) => c.key)).toEqual([KEY, KEY]);
    for (const text of [...files.values(), ...said, JSON.stringify(r.budget.entries), r.text]) {
      expect(text).not.toContain(KEY);
      expect(holdsAKey(text)).toBe(false);
    }
    expect(r.text).toMatch(/- Spent, by the service's own count of what was used: \$0\.856 over 2 requests\./);
    expect(r.text).toMatch(/- Not known: nothing\. Every request sent reported what it used\./);
    expect(r.text).toMatch(/- In all, at most \$0\.86: within the limit\./);
  }, 120_000);

  it('a cost that is not known is said, counted at its maximum, and stops the run when the limit could no longer cover a request: the case is cut short, the next is not run', async () => {
    // The first answer does not say what was used. Its maximum (about $2.60) stays counted; $4 cannot cover a second.
    const net = service(1);
    const r = await runLive(plan(4, ['edits', 'tactics']), { inner: net.inner, connect: (metered) => scripted(metered, 'claude-opus-5-5') }, registry);
    expect(net.calls).toHaveLength(1);
    expect(r.budget.unknownRequests).toBe(1);
    expect(r.budget.knownUsd).toBe(0);
    expect(r.budget.committedUsd).toBeLessThanOrEqual(4);
    expect(r.budget.refusals).toHaveLength(1);
    const edits = r.cases[0];
    expect(edits.requests.map((q) => q.now)).toEqual(['applied', 'error']);
    expect(edits.stopped).toMatch(/Stopped at the spending limit: a request was not sent\. It could cost up to \$2\.\d\d, and \$1\.\d\d of the \$4\.00 limit is left\./);
    // Judged as far as it got: the coin; the bridge was never asked for, so it is not judged (and not failed).
    const plays = edits.report!.checks.filter((c) => c.layer === 'plays').map((c) => [c.what, c.verdict]);
    expect(plays).toEqual([
      ['The coin is gold, and nothing else was changed for it', 'pass'],
      ['The bridge holds the player up', 'not judged'],
    ]);
    expect(edits.report!.layers.built).toBe('fail');
    expect(edits.report!.spent).toMatchObject({ usd: null, unknownRequests: 1 });
    expect(r.notRun).toEqual([{ id: 'tactics', why: 'The run had stopped at the spending limit.' }]);
    expect(r.text).toMatch(/\*\*Not known: 1 request, at most \$2\.\d\d\.\*\* Each counted against the limit at the most it could have cost/);
    expect(r.text).toMatch(/## Not run\n\n- 11\. A turn-based tactics skirmish: The run had stopped at the spending limit\./);
    expect(r.text).toMatch(/## Cut short\n\n- 16\. Two edits to a given game: Stopped at the spending limit/);
    expect(r.text).toMatch(/\| at most \$2\.\d\d unknown \(1 request\) \|/);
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
    const r = await runLive(plan(5, ['edits', 'tactics']), { inner: net.inner, connect: (metered) => scripted(metered, 'claude-opus-5-5') }, registry);
    writeFileSync(
      process.env.EVAL_LIVE_SAMPLE!,
      `> This is a sample of the report's form only. It was made in a test, on a connection that answers by hand and a\n> "service" that makes up what was used. No model was asked and nothing was spent. The second request was made to\n> say nothing of what it used, to show how an unknown cost is reported.\n\n${r.text.replace(/took [\d.]+ ms and the worst [\d.]+ ms/g, 'took under 2 ms and the worst under 16 ms').replace(/\| \d+ s \|/g, '| 1 s |')}`,
    );
    expect(r.budget.unknownRequests).toBe(1);
  }, 120_000);
});
