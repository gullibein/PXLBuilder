/**
 * The check made before the first request that costs (docs/engine-architecture-proposal.md §37): the service is
 * asked what it says of each model the run will use. It is a question about a model, not a request for an answer:
 * no model is run for it.
 *
 * It shows three things before anything is spent: that the key is accepted; that the key's workspace may use the
 * models; and that the service itself says a model takes in no more than the spending limit was worked out on
 * (meter.ts, WINDOW_TOKENS). If the service names a larger figure, the limit would not be a ceiling, and the run
 * does not start.
 *
 * Nothing but that one question, for those models, can leave through here. The key is handed to the client and is
 * in nothing this returns.
 */
import Anthropic from '@anthropic-ai/sdk';
import { CLAUDE_MODELS, type ClaudeModel } from '../../core/ai/claude';
import { WINDOW_TOKENS } from './meter';
import { SERVICE } from './provider';

export interface Preflight {
  ok: boolean;
  /** What was found, a line for each model. */
  lines: string[];
  /** Requests that left (one for each model asked about). */
  asked: number;
}

export async function preflight(options: { apiKey: string; inner: typeof fetch; models: ClaudeModel[]; /** A rehearsal's stand-in on this machine. */ baseURL?: string }): Promise<Preflight> {
  const base = options.baseURL ?? SERVICE;
  const models = [...new Set(options.models)];
  let asked = 0;
  // Only the question about one of these models goes out.
  const only = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method !== 'GET' || !models.some((m) => url === `${base}/v1/models/${m}`)) throw new Error(`The check before a run asks only what the service says of a model; this was ${method} ${url.replace(/^https?:\/\/[^/]+/, '')}.`);
    asked++;
    return options.inner(input, init);
  }) as typeof fetch;
  const client = new Anthropic({ apiKey: options.apiKey, baseURL: base, fetch: only, maxRetries: 0, dangerouslyAllowBrowser: true });
  const lines: string[] = [];
  let ok = true;
  const n = (v: number) => v.toLocaleString('en');
  for (const model of models) {
    const name = CLAUDE_MODELS[model].name;
    try {
      const info = await client.models.retrieve(model);
      const takes = info.max_input_tokens;
      if (info.id !== model) {
        ok = false;
        lines.push(`${name}: asked about ${model}, the service answered about "${info.id}". Not what the prices here are for.`);
      } else if (typeof takes !== 'number') {
        ok = false;
        lines.push(`${name}: the key is accepted, but the service did not say how many tokens the model takes in. The spending limit was worked out on ${n(WINDOW_TOKENS)}, and that cannot be confirmed.`);
      } else if (takes > WINDOW_TOKENS) {
        ok = false;
        lines.push(`${name}: the service says it takes in up to ${n(takes)} tokens. The spending limit was worked out on ${n(WINDOW_TOKENS)}: it would not be a ceiling.`);
      } else lines.push(`${name}: the key is accepted and may use it. The service says it takes in at most ${n(takes)} tokens${typeof info.max_tokens === 'number' ? ` and writes at most ${n(info.max_tokens)}` : ''}: no more than the spending limit was worked out on (${n(WINDOW_TOKENS)}).`);
    } catch (e) {
      ok = false;
      const status = (e as { status?: number }).status;
      lines.push(
        status === 401
          ? `${name}: the service did not accept the key (401).`
          : status === 403 || status === 404
            ? `${name}: the key was accepted, but it may not use this model, or the service does not know it (${status}).`
            : status
              ? `${name}: the service answered ${status} to the question about the model.`
              : `${name}: the service could not be reached (${(e as Error).message || 'no details'}).`,
      );
    }
  }
  return { ok, lines, asked };
}
