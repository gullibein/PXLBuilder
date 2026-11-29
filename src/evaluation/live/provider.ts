/**
 * The connection a live run asks through: the same request the app makes (core/ai/claude.ts, `askClaude`), by a
 * client whose every request goes through the meter and which asks once (the client's own repeat of a failed
 * request is off: a run repeats nothing by itself).
 *
 * The key is handed to the client and nowhere else. It is not kept in a field, written, logged or put in any error.
 */
import Anthropic from '@anthropic-ai/sdk';
import { askClaude, CLAUDE_MODELS, type ClaudeModel } from '../../core/ai/claude';
import { AIUnavailableError } from '../../core/ai/protocol';
import type { AIProvider } from '../../core/ai/provider';

/** The quick model that thinks aloud before a build, as in the app. */
export const QUICK: ClaudeModel = 'claude-haiku-5-5';

/** Where a run's requests go, and the key with them: here and nowhere else, whatever the environment says. */
export const SERVICE = 'https://api.anthropic.com';

export function liveClaude(options: { apiKey: string; fetch: typeof fetch; model: ClaudeModel; fallback?: boolean; /** A rehearsal's stand-in on this machine. */ baseURL?: string }): AIProvider {
  const { model } = options;
  // (maxRetries 0: a request that fails is not sent again by the client. dangerouslyAllowBrowser: the same runner can
  // be used from the app's page, where the key is the user's own, in their own browser.
  // baseURL is always said: the client would otherwise take one from the environment (ANTHROPIC_BASE_URL), and the
  // key would go wherever that points.)
  const client = new Anthropic({ apiKey: options.apiKey, baseURL: options.baseURL ?? SERVICE, fetch: options.fetch, maxRetries: 0, dangerouslyAllowBrowser: true });
  return {
    async thinkAloud(prompt, signal, onText) {
      const stream = client.messages.stream({ model: QUICK, max_tokens: 600, messages: [{ role: 'user', content: prompt }] }, { signal });
      let text = '';
      stream.on('text', (delta) => {
        text += delta;
        onText?.(text);
      });
      await stream.finalMessage();
      return text;
    },
    async respond(body, signal, trace, draft) {
      trace?.('sent', `Claude, a live evaluation run (${CLAUDE_MODELS[model].name}${body.speed === 'fast' ? ', fast' : ''})`);
      // (Asked without the hand-over to another model after a refusal, unless the run was told otherwise: §35.4.)
      const result = await askClaude(client, body, signal, model, (note) => trace?.('note', note), draft, { fallbacks: options.fallback === true });
      if (result.usage) {
        const u = result.usage;
        const k = (n: number) => n.toLocaleString('en-US');
        trace?.('note', `This request: ${u.cost === null ? 'cost unknown' : `$${u.cost < 1 ? u.cost.toFixed(3) : u.cost.toFixed(2)}`} (${u.model}: ${k(u.inputTokens + u.cacheWriteTokens + u.cacheReadTokens)} tokens in${u.cacheReadTokens ? ` (${k(u.cacheReadTokens)} from cache)` : ''} · ${k(u.outputTokens)} out)`);
      }
      trace?.('reply', result.ok ? JSON.stringify(result.response) : `Failed (${result.kind}): ${result.error}`);
      if (result.ok) return result.response;
      throw new AIUnavailableError(result.kind === 'auth' ? 'The Anthropic API key was not accepted.' : result.error, result.raw);
    },
  };
}

/**
 * The real network, for a real run. Inside the test runner it refuses: no test can make a request that costs.
 */
export function realFetch(): typeof fetch {
  const env = typeof process !== 'undefined' ? process.env : undefined;
  if (env?.VITEST || env?.NODE_ENV === 'test') throw new Error('A live run makes no request from inside the test runner.');
  return globalThis.fetch.bind(globalThis);
}
