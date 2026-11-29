import Anthropic from '@anthropic-ai/sdk';
import { beforeEach, describe, expect, it } from 'vitest';
import { askClaude, MAX_OUTPUT, MODEL, resetClaudeFeatures, usageCost } from './claude';
import type { AIRequestBody } from './protocol';

/**
 * The client as askClaude uses it: requests are streamed (stream(...).finalMessage()). A stand-in written with parse
 * (strict reply format) and create (without it) answers through them.
 */
function streaming(fake: { beta: { messages: { parse?: (p: never, o?: unknown) => unknown; create?: (p: never, o?: unknown) => unknown } } }): Anthropic {
  const { parse, create } = fake.beta.messages;
  const stream = (params: { output_config?: { format?: unknown } }, options?: unknown) => ({
    finalMessage: async () => {
      const call = params.output_config?.format ? parse : create;
      if (!call) throw new Error('no stand-in for this call');
      return call(params as never, options);
    },
  });
  return { beta: { messages: { ...fake.beta.messages, stream } } } as unknown as Anthropic;
}

/** A client whose one call records its parameters and answers. */
function fakeClient(seen: Record<string, unknown>[]): Anthropic {
  const parse = async (params: Record<string, unknown>) => {
    seen.push(params);
    return { stop_reason: 'end_turn', parsed_output: { kind: 'answer', message: 'Hi', changes: [], operations: [], needCode: null, starter: null } };
  };
  return streaming({ beta: { messages: { parse } } });
}
const body = (speed?: 'best' | 'fast'): AIRequestBody => ({ context: { scope: 'level' } as never, request: 'Hello', history: [], ...(speed ? { speed } : {}) });

describe('the Claude call', () => {
  beforeEach(() => resetClaudeFeatures());

  it('best quality: medium effort; fast: the same model at low effort', async () => {
    const seen: Record<string, unknown>[] = [];
    await askClaude(fakeClient(seen), body());
    await askClaude(fakeClient(seen), body('fast'));
    expect(seen.map((p) => p.model)).toEqual([MODEL, MODEL]);
    expect(seen.map((p) => (p.output_config as { effort: string }).effort)).toEqual(['medium', 'low']);
  });

  it("a rejected request says why, in Anthropic's words, with the request id", async () => {
    const failing = streaming({
      beta: {
        messages: {
          parse: async () => {
            throw new Anthropic.BadRequestError(400, { type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens: must be at most 128000' } }, undefined, new Headers({ 'request-id': 'req_123' }));
          },
        },
      },
    });
    const result = await askClaude(failing, body());
    expect(result).toMatchObject({ ok: false, error: 'AI request failed (400): max_tokens: must be at most 128000 (request req_123)' });
  });

  const rejected = (message: string) => new Anthropic.BadRequestError(400, { type: 'error', error: { type: 'invalid_request_error', message } }, undefined, new Headers());
  const answer = { kind: 'answer', message: 'Hi', changes: [], operations: [], needCode: null, starter: null };

  it('an account without the fallback beta: asks again without it, and from then on', async () => {
    const seen: Record<string, unknown>[] = [];
    const client = streaming({
      beta: {
        messages: {
          parse: async (params: Record<string, unknown>) => {
            seen.push(params);
            if (params.fallbacks) throw rejected('anthropic-beta: server-side-fallback-2026-07-01 is not available for your organization');
            return { stop_reason: 'end_turn', parsed_output: answer };
          },
        },
      },
    });
    expect(await askClaude(client, body())).toEqual({ ok: true, response: answer });
    expect(seen.map((p) => !!p.fallbacks)).toEqual([true, false]);
    expect(seen[1].betas).toBeUndefined();
    await askClaude(client, body());
    expect(seen).toHaveLength(3); // straight to the version that works
  });

  it('a refused reply format: the format goes in the prompt instead, and the answer is checked the same way', async () => {
    const seen: Record<string, unknown>[] = [];
    const client = streaming({
      beta: {
        messages: {
          parse: async () => {
            throw rejected('output_config.format: the schema is too complex');
          },
          create: async (params: Record<string, unknown>) => {
            seen.push(params);
            return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }] };
          },
        },
      },
    });
    expect(await askClaude(client, body('fast'))).toEqual({ ok: true, response: answer });
    const params = seen[0] as { output_config: Record<string, unknown>; system: { text: string }[] };
    expect(params.output_config).toEqual({ effort: 'low' });
    expect(params.system[0].text).toContain('REPLY FORMAT');
  });

  it('a model refusing the strict format says so in the console, and only that model asks without it', async () => {
    const notes: string[] = [];
    const used: string[] = [];
    const client = streaming({
      beta: {
        messages: {
          parse: async (params: { model: string }) => {
            used.push(`parse:${params.model}`);
            if (params.model === 'claude-haiku-5-5') throw rejected('output_config.format: the schema is too complex');
            return { stop_reason: 'end_turn', parsed_output: answer };
          },
          create: async (params: { model: string }) => {
            used.push(`create:${params.model}`);
            return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }] };
          },
        },
      },
    });
    await askClaude(client, body(), undefined, 'claude-haiku-5-5', (n) => notes.push(n));
    await askClaude(client, body(), undefined, 'claude-sonnet-5-5', (n) => notes.push(n));
    // Full format, then its compact form (both refused), then the reply tool; Sonnet keeps the full format.
    expect(used).toEqual(['parse:claude-haiku-5-5', 'parse:claude-haiku-5-5', 'create:claude-haiku-5-5', 'parse:claude-sonnet-5-5']);
    expect(notes[0]).toMatch(/Claude Haiku 5\.5 did not take the full strict reply format \(output_config\.format: the schema is too complex/);
    expect(notes[1]).toMatch(/did not take the compact strict reply format either/);
  });

  it('a model refusing the full strict format (too many union types) gets its compact form; the answer is read back to the full form', async () => {
    const notes: string[] = [];
    const formats: unknown[] = [];
    const systems: string[] = [];
    const compactAnswer = {
      kind: 'apply',
      message: 'Placed',
      changes: ['a coin'],
      operations: [{ op: 'place_instance', sceneId: 's1', definitionRef: 'def_1', x: 3, y: 4, name: '', ref: '' }],
      starter: '',
    };
    const client = streaming({
      beta: {
        messages: {
          parse: async (params: { output_config: { format: { schema?: Record<string, unknown> } }; system: { text: string }[] }) => {
            formats.push(params.output_config.format);
            systems.push(params.system[0].text);
            if (formats.length === 1) throw rejected('Schemas contains too many parameters with union types (29 parameters with type arrays or anyOf). This exceeds the limit of 16');
            return { stop_reason: 'end_turn', parsed_output: compactAnswer };
          },
        },
      },
    });
    const result = await askClaude(client, body(), undefined, 'claude-sonnet-5-5', (n) => notes.push(n));
    expect(result).toMatchObject({ ok: true, response: { kind: 'apply', needCode: null, starter: null } });
    const op = (result as { response: { operations: Record<string, unknown>[] } }).response.operations[0];
    expect(op).toMatchObject({ op: 'place_instance', name: null, ref: null, onTop: null });
    expect(notes[0]).toMatch(/Claude Sonnet 5\.5 did not take the full strict reply format .*compact form/);
    expect(systems[1]).toContain('REPLY FORMAT NOTE');
    // From then on, straight to the compact form.
    await askClaude(client, body(), undefined, 'claude-sonnet-5-5');
    expect(formats).toHaveLength(3);
    expect(JSON.stringify(formats[2])).toEqual(JSON.stringify(formats[1]));
  });

  it('an unreadable answer (format in the prompt) is asked for again with the problem; what came back goes to the console', async () => {
    const notes: string[] = [];
    const sent: { messages: { role: string; content: unknown }[] }[] = [];
    let replies = ['Sure! Here it is: {"kind": "answer", "message": "Hi" "changes": []}', JSON.stringify(answer)];
    const client = streaming({
      beta: {
        messages: {
          parse: async () => {
            throw rejected('output_config.format: the schema is too complex');
          },
          create: async (params: { messages: { role: string; content: unknown }[] }) => {
            sent.push(params);
            return { stop_reason: 'end_turn', content: [{ type: 'text', text: replies.shift() }], usage: { input_tokens: 100, output_tokens: 10 } };
          },
        },
      },
    });
    const result = await askClaude(client, body(), undefined, 'claude-sonnet-5-5', (n) => notes.push(n));
    expect(result).toMatchObject({ ok: true, response: answer, usage: { inputTokens: 200, outputTokens: 20 } });
    expect(sent).toHaveLength(2);
    expect(sent[1].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(String(sent[1].messages[2].content)).toMatch(/not valid JSON/);
    expect(notes.some((n) => /couldn't be read .*It began: Sure! Here it is/.test(n))).toBe(true);
    // Unreadable twice: a plain error, and the console has both beginnings.
    replies = ['{oops', '{still oops'];
    const again = await askClaude(client, body(), undefined, 'claude-sonnet-5-5', (n) => notes.push(n));
    expect(again).toMatchObject({ ok: false, error: expect.stringMatching(/could not be read \(twice/) });
    // (What came back is kept as it came, for the record of the request.)
    expect((again as { raw?: string }).raw).toBe('{still oops');
    expect(notes.at(-1)).toMatch(/Still not readable.*It began: \{still oops/);
  });

  it('without the strict format: a reply tool is offered (not forced), its input is the answer; a reply that writes tool calls as text is stopped and asked again', async () => {
    const notes: string[] = [];
    const sent: Record<string, unknown>[] = [];
    let replies: unknown[] = [
      { stop_reason: 'stop_sequence', content: [{ type: 'text', text: 'I need to see the code first.\n\n' }] },
      { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Here it is.' }, { type: 'tool_use', id: 't1', name: 'reply', input: answer }] },
    ];
    const client = streaming({
      beta: {
        messages: {
          parse: async () => {
            throw rejected('output_config.format: the schema is too complex');
          },
          create: async (params: Record<string, unknown>) => {
            sent.push(params);
            return replies.shift();
          },
        },
      },
    });
    expect(await askClaude(client, body(), undefined, 'claude-sonnet-5-5', (n) => notes.push(n))).toMatchObject({ ok: true, response: answer });
    const first = sent[0] as { tools: { name: string; input_schema: { type: string; properties: Record<string, unknown> } }[]; tool_choice: unknown; stop_sequences: string[]; system: { text: string }[] };
    expect(first.tools.map((t) => t.name)).toEqual(['reply']);
    expect(first.tools[0].input_schema.type).toBe('object');
    expect(Object.keys(first.tools[0].input_schema.properties)).toEqual(expect.arrayContaining(['kind', 'message', 'operations']));
    expect(first.tool_choice).toEqual({ type: 'auto' });
    expect(first.stop_sequences).toEqual(['<invoke', '<function_calls']);
    expect(first.system.map((b) => b.text).join('')).toMatch(/Call the reply tool exactly once/);
    expect(notes.some((n) => /began writing a tool call as text/.test(n))).toBe(true);
    expect(String((sent[1] as { messages: { content: unknown }[] }).messages.at(-1)!.content)).toMatch(/calling the reply tool/);
    // A plain JSON answer (no tool call) is still read.
    replies = [{ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }] }];
    expect(await askClaude(client, body(), undefined, 'claude-sonnet-5-5')).toMatchObject({ ok: true, response: answer });
  });

  it('other rejections are reported, not retried', async () => {
    let calls = 0;
    const client = streaming({ beta: { messages: { parse: async () => { calls++; throw rejected('messages: text content blocks must be non-empty'); } } } });
    expect(await askClaude(client, body())).toMatchObject({ ok: false, error: 'AI request failed (400): messages: text content blocks must be non-empty' });
    expect(calls).toBe(1);
  });

  it('no API credit: says so, and that a Claude subscription is billed separately', async () => {
    let calls = 0;
    const client = streaming({
      beta: {
        messages: {
          parse: async () => {
            calls++;
            throw rejected('Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.');
          },
        },
      },
    });
    const result = await askClaude(client, body());
    expect(result).toMatchObject({ ok: false, status: 402 });
    expect(!result.ok && result.error).toMatch(/no credit left.*paid separately from a Claude subscription/);
    expect(calls).toBe(1);
  });

  it('the chosen model is asked; the system prompt is cached for an hour and the game data for the request', async () => {
    const seen: Record<string, unknown>[] = [];
    await askClaude(fakeClient(seen), body(), undefined, 'claude-haiku-5-5');
    const p = seen[0] as { model: string; system: { cache_control: unknown }[]; messages: { content: { text: string; cache_control?: unknown }[] }[] };
    expect(p.model).toBe('claude-haiku-5-5');
    expect(p.system[0].cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
    const [data, rest] = p.messages[0].content;
    expect(data.text.startsWith('CONTEXT')).toBe(true);
    expect(data.cache_control).toEqual({ type: 'ephemeral' });
    expect(rest.text).toContain('REQUEST\nHello');
    expect(rest).not.toHaveProperty('cache_control');
  });

  it("a request's cost comes from the API's token counts (cache writes and reads priced as Anthropic prices them)", async () => {
    // Opus 5.5: $4 in, $20 out per million; an hour's cache write 2×, a 5-minute one 1.25×, a read $0.20 (a twentieth).
    const u = usageCost('claude-opus-5-5', {
      input_tokens: 1000,
      output_tokens: 2000,
      cache_read_input_tokens: 20000,
      cache_creation_input_tokens: 30000,
      cache_creation: { ephemeral_1h_input_tokens: 25000, ephemeral_5m_input_tokens: 5000 },
    });
    expect(u.cost).toBeCloseTo((1000 * 4 + 25000 * 8 + 5000 * 5 + 20000 * 0.2 + 2000 * 20) / 1e6, 10);
    // (Sonnet 5.5 reads from the cache at $0.10.)
    expect(usageCost('claude-sonnet-5-5', { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1e6 }).cost).toBeCloseTo(0.1, 10);
    expect(usageCost('claude-haiku-5-5', { input_tokens: 1e5, output_tokens: 1e6 }).cost).toBeCloseTo(0.01 + 0.5, 10);
    // Haiku is priced by the length of the prompt: over 100,000 tokens (cache reads and writes counted), the whole
    // request pays the higher prices.
    expect(usageCost('claude-haiku-5-5', { input_tokens: 1e6, output_tokens: 1e6 }).cost).toBeCloseTo(0.5 + 2.5, 10);
    expect(usageCost('claude-haiku-5-5', { input_tokens: 1, output_tokens: 0, cache_read_input_tokens: 1e5 }).cost).toBeCloseTo((0.5 + 1e5 * 0.05) / 1e6, 12);
    // Run in the United States only (a workspace can be set so without the request asking): a tenth more, every part.
    expect(usageCost('claude-opus-5-5', { input_tokens: 1e6, output_tokens: 1e6, inference_geo: 'us' }).cost).toBeCloseTo(24 * 1.1, 10);
    expect(usageCost('claude-opus-5-5', { input_tokens: 1e6, output_tokens: 1e6, inference_geo: 'global' }).cost).toBeCloseTo(24, 10);
    expect(usageCost('some-other-model', { input_tokens: 1, output_tokens: 1 }).cost).toBeNull();
    // The answer carries it.
    const client = streaming({ beta: { messages: { parse: async () => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', parsed_output: answer, usage: { input_tokens: 10, output_tokens: 10 } }) } } });
    expect((await askClaude(client, body())).usage?.cost).toBeCloseTo(240 / 1e6, 12);
  });

  // An answer of two whole operations and the start of a third, as it reads when it stops in the middle.
  const place = (x: number) => ({ op: 'place_instance', sceneId: 's1', definitionRef: 'def_1', x, y: 4, name: null, ref: null, onTop: null });
  const whole = JSON.stringify({ kind: 'preview', message: 'A chess board.', changes: ['Placed the pieces'], operations: [place(1), place(2), place(3)], needCode: null, starter: null });
  const partial = whole.slice(0, whole.lastIndexOf('{"op"') + 30);

  it('an answer has the most room the models give; a model that refuses it is asked with less, from then on', async () => {
    const seen: Record<string, unknown>[] = [];
    await askClaude(fakeClient(seen), body());
    expect(seen[0].max_tokens).toBe(MAX_OUTPUT);
    expect(MAX_OUTPUT).toBe(128_000);
    const notes: string[] = [];
    const tokens: unknown[] = [];
    const picky = streaming({
      beta: {
        messages: {
          parse: async (p: { max_tokens: number }) => {
            tokens.push(p.max_tokens);
            if (p.max_tokens > 64_000) throw rejected('max_tokens: 128000 > 64000, which is the maximum allowed number of output tokens for this model');
            return { stop_reason: 'end_turn', parsed_output: answer };
          },
        },
      },
    });
    expect((await askClaude(picky, body(), undefined, MODEL, (m) => notes.push(m))).ok).toBe(true);
    expect((await askClaude(picky, body())).ok).toBe(true);
    expect(tokens).toEqual([128_000, 64_000, 64_000]);
    expect(notes.join('\n')).toMatch(/did not take 128,000 tokens of room.*asking with 64,000/);
  });

  it('an answer cut off at the length limit is not thrown away: the changes that arrived whole are applied, and it says first that the rest is missing', async () => {
    const cut = streaming({ beta: { messages: { parse: async () => ({ model: MODEL, stop_reason: 'max_tokens', content: [{ type: 'text', text: partial }], usage: { input_tokens: 10, output_tokens: 128000 } }) } } });
    const r = await askClaude(cut, body());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.response.operations).toEqual([place(1), place(2)]);
    expect(r.response.kind).toBe('preview');
    expect(r.response.changes[0]).toBe("⚠ The AI's answer was cut off at the length limit: its first 2 changes arrived whole and are applied, the rest is missing. Ask it to finish the rest (or ask for less at once).");
    expect(r.response.changes[1]).toBe('Placed the pieces');
    expect(r.response.message).toMatch(/^⚠ The AI's answer was cut off[^]*A chess board\.$/);
    // (It is paid for all the same, and says so.)
    expect(r.usage?.outputTokens).toBe(128000);
    // Cut before one change was whole (in its thinking, or inside the first one): nothing to keep, said as before.
    const early = streaming({ beta: { messages: { parse: async () => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text: whole.slice(0, whole.indexOf('{"op"') + 12) }] }) } } });
    expect(await askClaude(early, body())).toMatchObject({ ok: false, error: 'The AI response was incomplete. Try a smaller request.' });
  });

  it('the connection lost while a long answer is being written: what arrived whole is kept; with nothing whole, the error says what happened', async () => {
    // (A stream as the SDK gives it: the text so far is heard as it is written; the end never comes.)
    const dropping = (text: string) =>
      ({
        beta: {
          messages: {
            stream: () => {
              const heard: ((delta: string, soFar: string) => void)[] = [];
              return {
                on: (event: string, f: (delta: string, soFar: string) => void) => void (event === 'text' && heard.push(f)),
                finalMessage: async () => {
                  for (const f of heard) f(text, text);
                  throw new Error('network error');
                },
              };
            },
          },
        },
      }) as unknown as Anthropic;
    const notes: string[] = [];
    const r = await askClaude(dropping(partial), body(), undefined, MODEL, (m) => notes.push(m));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.response.operations).toEqual([place(1), place(2)]);
    expect(r.response.changes[0]).toMatch(/^⚠ The AI's answer was interrupted \(the connection was lost while it was being written\): its first 2 changes arrived whole and are applied, the rest is missing/);
    expect(notes.join('\n')).toMatch(/The connection was lost while .* was writing its answer \(network error\)/);
    const nothing = await askClaude(dropping('{"kind":"preview","message":"A chess'), body());
    expect(nothing).toMatchObject({ ok: false, error: 'The connection to the AI was lost while it was writing its answer (network error), before any complete change had arrived: nothing was changed. Try again; if it keeps happening, ask for less at once.' });
    // (Not reached at all, nothing written yet: as before.)
    const unreachable = { beta: { messages: { stream: () => ({ on: () => undefined, finalMessage: async () => { throw new Anthropic.APIConnectionError({ message: 'Connection error.' }); } }) } } } as unknown as Anthropic;
    expect(await askClaude(unreachable, body())).toMatchObject({ ok: false, error: 'Could not reach the Anthropic API (network or browser blocked the request).' });
  });

  it("the app's fixed reference goes after the instructions and is cached with them", async () => {
    const seen: Record<string, unknown>[] = [];
    await askClaude(fakeClient(seen), { ...body(), reference: 'EDITOR SETTINGS\n- inspector' });
    const system = (seen[0] as { system: { text: string; cache_control?: unknown }[] }).system;
    expect(system).toHaveLength(2);
    expect(system[0].cache_control).toBeUndefined();
    expect(system[1]).toEqual({ type: 'text', text: 'EDITOR SETTINGS\n- inspector', cache_control: { type: 'ephemeral', ttl: '1h' } });
  });
});
