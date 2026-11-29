/**
 * The live runner (V1.5b; docs/engine-architecture-proposal.md §35): cases asked of a real model through the real
 * request flow, within a spending limit that is a guarantee. It is started by a person, shows what it will do and
 * what that may cost before anything is sent, and repeats nothing by itself: a request that fails is reported, not
 * made again; a case is run once.
 *
 * It takes the network as a parameter. The tests give it one that answers from a script, and prove the spending
 * controls on that; a real run gives it the real one (provider.ts: `realFetch`, which refuses inside the tests).
 */
import type { ClaudeModel } from '../../core/ai/claude';
import { CLAUDE_MODELS } from '../../core/ai/claude';
import type { AIContext } from '../../core/ai/context';
import type { AIProvider } from '../../core/ai/provider';
import type { ComponentRegistry } from '../../core/components/registry';
import { projectToBundle } from '../../core/serialization/serialize';
import { conversationKey, logExchange } from '../../editor/ai/aiLog';
import { clearDiagnostics, diagnosticsFor, withoutKeys } from '../../editor/ai/diagnostics';
import { runPrompt, setAIProvider, type PromptOutcome } from '../../editor/ai/runPrompt';
import { startNewGame } from '../../editor/persistence';
import { useEditor } from '../../editor/store';
import { caseById, type EvalCase } from '../cases';
import { builtChecks } from '../replay';
import { evaluate, reportText, type CaseReport, type Spent } from '../report';
import { Budget } from './budget';
import { DEAREST_FALLBACK, maxCostOf, meter, type Meter } from './meter';

export interface LivePlan {
  caseIds: string[];
  model: ClaudeModel;
  /** The most the run may cost. A guarantee: no request is sent that could take the run past it. */
  limitUsd: number;
  /** The most requests the run may send in all. */
  maxRequests: number;
  /** How long one request may take before it is given up (its cost then counts as unknown, at its maximum). */
  requestMinutes: number;
  /**
   * Whether the service may hand a refused request to another model, as the app lets it. Off for a run unless asked
   * for: what that model costs is not in the request, so the maximum would rest on an assumption.
   */
  fallback: boolean;
}

/** By the six builds on record (§33.6): what a new game cost. */
const SEEN = { lowUsd: 1.25, highUsd: 3.8, requestsLow: 2, requestsHigh: 4 };
/** A request as the app makes one for a new game: about this many bytes, with this much room for the answer. */
const TYPICAL = { bytes: 260_000, maxTokens: 128_000 };

/** What a run will do and may cost, in words, for the person who starts it. Nothing is sent to show it. */
export function planText(plan: LivePlan): string {
  const cases = plan.caseIds.map(caseById);
  const m = CLAUDE_MODELS[plan.model];
  const typical = maxCostOf(JSON.stringify({ model: plan.model, max_tokens: TYPICAL.maxTokens, ...(plan.fallback ? { fallbacks: 'default' } : {}), system: [{ cache_control: { ttl: '1h' } }], pad: 'x'.repeat(TYPICAL.bytes) }));
  const perRequest = 'usd' in typical ? typical.usd : NaN;
  const requests = cases.reduce((n, c) => n + 1 + c.followUps.length, 0);
  const lines = [
    `Live evaluation: ${cases.length} case${cases.length === 1 ? '' : 's'}, ${requests} request${requests === 1 ? '' : 's'} by a person's count (the flow asks the model two to four times for each).`,
    ...cases.map((c) => `  ${String(c.number).padStart(2)}. ${c.title}${c.followUps.length ? ` (then: ${c.followUps.map((f) => `"${f.prompt}"`).join(', ')})` : ''}`),
    '',
    `Model: ${m.name} (${plan.model}). Prices used, US$ per million tokens: ${m.input} in, ${m.output} out, ${m.cacheRead} read from cache; written to cache 1.25 times the input price (five minutes) or twice (an hour).`,
    `These are the prices in this repository (core/ai/claude.ts). The limit is only as right as they are: check them against the provider's price list before a run.`,
    '',
    `Spending limit: $${plan.limitUsd.toFixed(2)}. It is a ceiling, not an estimate:`,
    `  - before each request, the most it can cost is worked out from the request itself and set aside; a request that does not fit in what is left is not sent, and the run stops there;`,
    `  - a request in flight keeps its maximum set aside until its answer has been read to the end;`,
    `  - a request whose cost cannot be known afterwards goes on counting at its maximum;`,
    `  - the most a request can cost: every byte of it taken as a token at twice the input price, and the whole room for the answer (${TYPICAL.maxTokens.toLocaleString('en')} tokens) at the output price${plan.fallback ? `; and the same again at $${DEAREST_FALLBACK.input * 2} and $${DEAREST_FALLBACK.output}, taking it that no dearer model answers after a refusal (an assumption)` : ''}.`,
    plan.fallback
      ? `  - the service may hand a refused request to another model, as in the app. A request another model answered is reported as of unknown cost.`
      : `  - the service is not let hand a refused request to another model (the app lets it): what that would cost is not in the request. A refused request is reported as refused.`,
    `    For a request of the size the app makes for a new game that is about $${perRequest.toFixed(2)}, where such a request has really cost $0.30 to $1.10.`,
    `  - so the run stops when less than about $${perRequest.toFixed(2)} of the limit is left: with this limit, after about $${Math.max(0, plan.limitUsd - perRequest).toFixed(2)} really spent.`,
    '',
    `Estimate, from the six builds on record: $${SEEN.lowUsd} to $${SEEN.highUsd} a new game, so about $${(cases.length * SEEN.lowUsd).toFixed(0)} to $${(cases.length * SEEN.highUsd).toFixed(0)} for these. The estimate is not the limit.`,
    `At most ${plan.maxRequests} requests in all; each given up after ${plan.requestMinutes} minutes. Nothing is asked twice by the runner: a request that fails is reported as failed.`,
  ];
  return lines.join('\n');
}

export interface LiveCase {
  id: string;
  /** The case judged; null: its first request was never sent. */
  report: CaseReport | null;
  requests: { request: string; now: string; message: string }[];
  /** Why it was cut short, if it was. */
  stopped: string | null;
}

export interface LiveResult {
  cases: LiveCase[];
  notRun: { id: string; why: string }[];
  budget: Budget;
  requestsSent: number;
  /** The whole report (Markdown). */
  text: string;
}

export interface LiveHooks {
  /** A file to keep (a case's recording, the report). The runner writes nothing itself. */
  write?: (name: string, text: string) => void;
  say?: (line: string) => void;
}

const spentOf = (budget: Budget, from: number, retries: number, seconds: number, model: string): Spent => {
  const mine = budget.entries.slice(from);
  const known = mine.filter((e) => e.usd !== null);
  const unknown = mine.filter((e) => e.usd === null);
  const sum = (list: (number | null)[]) => (list.some((n) => n !== null) ? list.reduce<number>((n, v) => n + (v ?? 0), 0) : null);
  return {
    requests: mine.length,
    retries,
    tokensIn: sum(mine.map((e) => e.tokensIn)),
    tokensOut: sum(mine.map((e) => e.tokensOut)),
    usd: known.length || !unknown.length ? Math.round(known.reduce((n, e) => n + (e.usd ?? 0), 0) * 1000) / 1000 : null,
    seconds,
    model,
    ...(unknown.length ? { unknownRequests: unknown.length, unknownAtMostUsd: Math.round(unknown.reduce((n, e) => n + e.maxUsd, 0) * 100) / 100 } : {}),
  };
};

/**
 * Runs the plan. `inner`: the network (the real one, or a test's). `connect`: makes the connection that asks through
 * the metered network it is given.
 */
export async function runLive(plan: LivePlan, net: { inner: typeof fetch; connect: (metered: typeof fetch) => AIProvider }, registry: ComponentRegistry, hooks: LiveHooks = {}): Promise<LiveResult> {
  const budget = new Budget(plan.limitUsd);
  const where = { now: '' };
  const m: Meter = meter(budget, net.inner, { maxRequests: plan.maxRequests, label: () => where.now });
  const provider = net.connect(m.fetch);
  const say = hooks.say ?? (() => undefined);
  const out: LiveResult = { cases: [], notRun: [], budget, requestsSent: 0, text: '' };
  setAIProvider(provider);
  // While a run lasts, the only way out to the network is the meter: anything else that reaches for it is stopped.
  const open = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new Error('A live run makes no request but through its meter.'))) as typeof fetch;
  try {
    for (const id of plan.caseIds) {
      const c: EvalCase = caseById(id);
      if (budget.refusals.length) {
        out.notRun.push({ id, why: 'The run had stopped at the spending limit.' });
        continue;
      }
      say(`${c.number}. ${c.title}`);
      clearDiagnostics();
      const given = c.given?.(registry);
      if (given) useEditor.getState().loadProject(given);
      else startNewGame('platformer', true);
      const before = useEditor.getState().project;
      const started = Date.now();
      const entriesFrom = budget.entries.length;
      const refusalsFrom = budget.refusals.length;
      const made: LiveCase['requests'] = [];
      const ask = async (request: string, first: boolean): Promise<PromptOutcome> => {
        where.now = `${c.id}: "${request.slice(0, 40)}"`;
        const ctx: AIContext = { kind: 'project', sceneId: useEditor.getState().activeSceneId ?? useEditor.getState().project.startSceneId };
        const steps: { ms: number; kind: 'sent' | 'reply' | 'check' | 'retry' | 'note' | 'error'; text: string }[] = [];
        const t0 = Date.now();
        let outcome: PromptOutcome;
        try {
          outcome = await runPrompt(ctx, request, AbortSignal.timeout(plan.requestMinutes * 60_000), (kind, text) => void steps.push({ ms: Date.now() - t0, kind, text }), first && !given ? { newGame: true, sprites: c.sprites } : {});
        } catch (e) {
          outcome = { status: 'error', message: (e as Error).message };
        }
        await m.idle();
        logExchange(ctx, conversationKey(ctx), request, outcome, steps);
        made.push({ request, now: outcome.status, message: 'message' in outcome ? outcome.message : '' });
        say(`   "${request.slice(0, 50)}": ${outcome.status}. ${budget.line()}`);
        return outcome;
      };
      const ok = (o: PromptOutcome) => o.status === 'applied' || o.status === 'message';
      let followUps = 0;
      if (ok(await ask(c.prompt, true))) {
        for (const f of c.followUps) {
          if (budget.refusals.length > refusalsFrom) break;
          if (!ok(await ask(f.prompt, false))) break;
          followUps++;
        }
      }
      const refused = budget.refusals.slice(refusalsFrom);
      const stopped = refused.length ? `Stopped at the spending limit: a request was not sent. ${refused[0].why}` : null;
      const project = useEditor.getState().project;
      const diagnostics = diagnosticsFor(project.id);
      const nothingSent = budget.entries.length === entriesFrom;
      if (nothingSent && stopped) {
        // Not one request of the case was sent: there is no game to judge.
        out.cases.push({ id, report: null, requests: made, stopped });
        out.notRun.push({ id, why: stopped });
        continue;
      }
      const retries = diagnostics.reduce((n, d) => n + d.exchanges.filter((x) => 'error' in x.answer).length, 0);
      const spent = spentOf(budget, entriesFrom, retries, (Date.now() - started) / 1000, plan.model);
      const operations = diagnostics.flatMap((d) => d.exchanges.flatMap((x) => ('error' in x.answer ? [] : ((x.answer.operations ?? []) as unknown as { op: string }[]))));
      const report = evaluate(c, project, registry, { source: `a live run: ${CLAUDE_MODELS[plan.model].name}${stopped ? ', cut short at the spending limit' : ''}`, built: builtChecks(made, diagnostics), before, operations, spent, followUps, requestsMade: made.filter((r) => ok({ status: r.now } as PromptOutcome)).length });
      out.cases.push({ id, report, requests: made, stopped });
      // The recording: the game and how it was made, as "Save with history" writes it (and searched for a key the same way).
      hooks.write?.(
        `${id}.with-history.pxlproj.json`,
        withoutKeys(
          JSON.stringify({
            ...projectToBundle(project),
            diagnostics: { about: 'Saved by the live evaluation runner: the game and how it was made. No API key is ever in here.', version: __PXL_VERSION__, saved: new Date().toISOString(), ai: { vendor: 'claude', claudeModel: plan.model }, case: id, requests: diagnostics, spent },
          }),
        ),
      );
    }
  } finally {
    globalThis.fetch = open;
    setAIProvider(null);
    await m.idle();
  }
  out.requestsSent = m.sent;
  out.text = withoutKeys(liveReportText(plan, out));
  hooks.write?.('report.md', out.text);
  return out;
}

/** The report of a live run: the cases as judged, then what was spent and what was not run. */
export function liveReportText(plan: LivePlan, r: LiveResult): string {
  const b = r.budget;
  const reports = r.cases.map((c) => c.report).filter((x): x is CaseReport => !!x);
  const lines = [reportText(reports, `Live evaluation: ${CLAUDE_MODELS[plan.model].name}`), '## Spending', ''];
  lines.push(`- Limit: $${b.limitUsd.toFixed(2)}.`);
  lines.push(`- Spent, by the service's own count of what was used: $${b.knownUsd.toFixed(3)} over ${b.entries.filter((e) => e.usd !== null).length} request${b.entries.filter((e) => e.usd !== null).length === 1 ? '' : 's'}.`);
  if (b.unknownRequests) {
    lines.push(`- **Not known: ${b.unknownRequests} request${b.unknownRequests === 1 ? '' : 's'}, at most $${b.unknownAtMostUsd.toFixed(2)}.** Each counted against the limit at the most it could have cost:`);
    for (const e of b.entries.filter((x) => x.usd === null)) lines.push(`  - ${e.label}: at most $${e.maxUsd.toFixed(2)}; ${e.note}.`);
  } else lines.push('- Not known: nothing. Every request sent reported what it used.');
  lines.push(`- In all, at most $${b.committedUsd.toFixed(2)}: within the limit.`);
  lines.push(`- Requests sent: ${r.requestsSent} (the most allowed: ${plan.maxRequests}). Requests not sent, to keep within the limit: ${b.refusals.length}.`);
  for (const x of b.refusals) lines.push(`  - ${x.label}: ${x.why}`);
  if (r.notRun.length) {
    lines.push('', '## Not run', '');
    for (const n of r.notRun) lines.push(`- ${caseById(n.id).number}. ${caseById(n.id).title}: ${n.why}`);
  }
  const cut = r.cases.filter((c) => c.stopped && c.report);
  if (cut.length) {
    lines.push('', '## Cut short', '');
    for (const c of cut) lines.push(`- ${caseById(c.id).number}. ${caseById(c.id).title}: ${c.stopped} It is judged as far as it got; what was not asked is not judged.`);
  }
  lines.push('', '## Each request, as charged', '', '| Request | Most it could cost | Cost | Tokens in | Tokens out | |', '|---|---:|---:|---:|---:|---|');
  for (const e of b.entries) lines.push(`| ${e.label} | $${e.maxUsd.toFixed(2)} | ${e.usd === null ? 'unknown' : `$${e.usd.toFixed(3)}`} | ${e.tokensIn?.toLocaleString('en') ?? ''} | ${e.tokensOut?.toLocaleString('en') ?? ''} | ${e.note} |`);
  return `${lines.join('\n')}\n`;
}
