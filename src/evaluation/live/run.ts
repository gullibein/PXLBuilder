/**
 * The live runner (V1.5b; docs/engine-architecture-proposal.md §35, §36): cases asked of a real model through the real
 * request flow, within a spending limit (what it guarantees and what it rests on: meter.ts). It is started by a person, shows what it will do and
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
import { ALLOWANCE_TOKENS, maxCostOf, meter, PICTURE_TOKENS, type Meter } from './meter';

export interface LivePlan {
  caseIds: string[];
  model: ClaudeModel;
  /** The most the run may cost: no request is sent whose figure (see `reserve`) does not fit in what is left of it. */
  limitUsd: number;
  /**
   * The figure set aside for each request (meter.ts). 'limits': the most the service's own published limits let a
   * request cost; the limit is then a ceiling by those limits and the prices. 'contents': the estimate by what the
   * request holds; lower, so more of the limit can be spent, and not a guarantee.
   */
  reserve: 'limits' | 'contents';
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

/** When the prices in core/ai/claude.ts were last read against the provider's price list. */
export const PRICES_CHECKED = '2026-11-29';
/** By the six builds on record (§33.6): what a new game cost. */
const SEEN = { lowUsd: 1.25, highUsd: 3.8, requestsLow: 2, requestsHigh: 4 };
/** A request as the app makes one for a new game: about this many bytes, with this much room for the answer. */
const TYPICAL = { bytes: 260_000, maxTokens: 128_000 };

/** What a run will do and may cost, in words, for the person who starts it. Nothing is sent to show it. */
export function planText(plan: LivePlan): string {
  const cases = plan.caseIds.map(caseById);
  const m = CLAUDE_MODELS[plan.model];
  const figure = (model: string, bytes: number, maxTokens: number) => {
    const f = maxCostOf(JSON.stringify({ model, max_tokens: maxTokens, ...(plan.fallback ? { fallbacks: 'default' } : {}), system: [{ type: 'text', text: 'x'.repeat(bytes), cache_control: { type: 'ephemeral', ttl: '1h' } }], messages: [] }));
    if ('unknown' in f) throw new Error(f.unknown);
    return f;
  };
  const typical = figure(plan.model, TYPICAL.bytes, TYPICAL.maxTokens);
  const quick = figure('claude-haiku-5-5', 200, 600);
  const set = plan.reserve === 'contents' ? typical.contentsUsd : typical.limitsUsd;
  const requests = cases.reduce((n, c) => n + 1 + c.followUps.length, 0);
  const $ = (n: number) => `$${n.toFixed(2)}`;
  const lines = [
    `Live evaluation: ${cases.length} case${cases.length === 1 ? '' : 's'}, ${requests} request${requests === 1 ? '' : 's'} by a person's count (the flow asks the model two to four times for each).`,
    ...cases.map((c) => `  ${String(c.number).padStart(2)}. ${c.title}${c.followUps.length ? ` (then: ${c.followUps.map((f) => `"${f.prompt}"`).join(', ')})` : ''}`),
    '',
    `Model: ${m.name} (${plan.model}). Prices used, US$ per million tokens: ${m.input} in, ${m.output} out, ${m.cacheRead} read from cache; written to cache 1.25 times the input price (five minutes) or twice (an hour); a tenth more on everything where a workspace is set to run in the United States only.`,
    `These are the prices in this repository (core/ai/claude.ts), checked against the provider's price list on ${PRICES_CHECKED}. The limit is only as right as they are: check them again on the day of a run.`,
    '',
    `Spending limit: ${$(plan.limitUsd)}.`,
    `Before each request two figures are worked out from it, and one of them is set aside. A request whose figure does not fit in what is left is not sent, and the run stops there. A request in flight keeps its figure set aside until its answer has been read to the end; one whose cost cannot be known afterwards goes on counting at its figure.`,
    `  1. By the service's own limits: ${$(typical.limitsUsd)} for a request to ${m.name}, whatever is in it: ${typical.how}.`,
    `     Nothing is assumed about how the service counts tokens or what it adds around a request: a request longer than the model takes is turned away, and a request turned away is not charged.`,
    `  2. By the request's contents, an estimate: about ${$(typical.contentsUsd)} for a request of the size the app makes for a new game (every byte taken as a token, a picture as ${PICTURE_TOKENS.toLocaleString('en')}, and ${ALLOWANCE_TOKENS.toLocaleString('en')} for what the service adds).`,
    `     It rests on two things that cannot be checked from outside: that a token is never less than a byte (how the service counts is not published), and that what the service adds fits the allowance (it publishes a size for tools only: 286 tokens).`,
    `     Such a request has really cost $0.30 to $1.10.`,
    plan.reserve === 'contents'
      ? `This run sets aside figure 2, the estimate (asked for). THE LIMIT IS THEN KEPT BY AN ESTIMATE, NOT GUARANTEED. If the service counts more tokens into a request than the estimate allowed, the run stops at once; a request in flight at that moment can have cost up to figure 1, so the run can pass the limit by at most ${$(typical.limitsUsd - typical.contentsUsd)} for each request then in flight.`
      : `This run sets aside figure 1. The limit is a ceiling by the service's published limits and these prices${plan.fallback ? ', and by the assumption about the other model below' : ''}.`,
    `  So the run stops when less than about ${$(set)} of the limit is left: with this limit, after about ${$(Math.max(0, plan.limitUsd - set))} really spent. (The quick model's few lines before a build: ${$(plan.reserve === 'contents' ? quick.contentsUsd : quick.limitsUsd)} set aside while they are in flight.)`,
    plan.fallback
      ? `  The service may hand a refused request to another model, as in the app: the same again is set aside for it, taking it that no dearer model answers after a refusal (an assumption). A request another model answered is reported as of unknown cost.`
      : `  The service is not let hand a refused request to another model (the app lets it): what that would cost is not in the request. A refused request is reported as refused.`,
    `What every figure still rests on, and no arithmetic here can check: that the prices above are the service's; that a request it turns away is not charged (its billing page says so); and that what it reports as used is what it charges.`,
    `The surest ceiling is the service's own, set beside this one: a key of a workspace with a monthly spend limit of the same amount, or prepaid credit with automatic top-up off.`,
    '',
    `Estimate, from the six builds on record: $${SEEN.lowUsd} to $${SEEN.highUsd} a new game, so about $${(cases.length * SEEN.lowUsd).toFixed(0)} to $${(cases.length * SEEN.highUsd).toFixed(0)} for these. The estimate is not the limit: cases the limit does not reach are reported as not run.`,
    `At most ${plan.maxRequests} requests in all; each given up after ${plan.requestMinutes} minutes (a request given up while the service was answering is still charged: it counts at its figure). Nothing is asked twice by the runner: a request that fails is reported as failed.`,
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
  const m: Meter = meter(budget, net.inner, { maxRequests: plan.maxRequests, label: () => where.now, reserve: plan.reserve });
  const provider = net.connect(m.fetch);
  const say = hooks.say ?? (() => undefined);
  const out: LiveResult = { cases: [], notRun: [], budget, requestsSent: 0, text: '' };
  // The report and the spending so far are kept after every case, not only at the end: a run that is interrupted
  // leaves its record up to the last case finished.
  const keep = () => {
    out.requestsSent = m.sent;
    out.text = withoutKeys(liveReportText(plan, out));
    hooks.write?.('report.md', out.text);
    hooks.write?.('spending.json', withoutKeys(JSON.stringify({ limitUsd: budget.limitUsd, setAside: plan.reserve, knownUsd: budget.knownUsd, unknownRequests: budget.unknownRequests, unknownAtMostUsd: budget.unknownAtMostUsd, atMostUsd: budget.committedUsd, requests: budget.entries, notSent: budget.refusals }, null, 1)));
  };
  setAIProvider(provider);
  // While a run lasts, the only way out to the network is the meter: anything else that reaches for it is stopped.
  const open = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new Error('A live run makes no request but through its meter.'))) as typeof fetch;
  try {
    for (const id of plan.caseIds) {
      const c: EvalCase = caseById(id);
      if (budget.refusals.length) {
        out.notRun.push({ id, why: m.tripped ? `The run had stopped. ${m.tripped}` : 'The run had stopped at the spending limit.' });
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
      const stopped = refused.length ? (m.tripped ? `A request was not sent. ${refused[0].why}` : `Stopped at the spending limit: a request was not sent. ${refused[0].why}`) : null;
      const project = useEditor.getState().project;
      const diagnostics = diagnosticsFor(project.id);
      const nothingSent = budget.entries.length === entriesFrom;
      if (nothingSent && stopped) {
        // Not one request of the case was sent: there is no game to judge.
        out.cases.push({ id, report: null, requests: made, stopped });
        out.notRun.push({ id, why: stopped });
        keep();
        continue;
      }
      const retries = diagnostics.reduce((n, d) => n + d.exchanges.filter((x) => 'error' in x.answer).length, 0);
      const spent = spentOf(budget, entriesFrom, retries, (Date.now() - started) / 1000, plan.model);
      const operations = diagnostics.flatMap((d) => d.exchanges.flatMap((x) => ('error' in x.answer ? [] : ((x.answer.operations ?? []) as unknown as { op: string }[]))));
      const report = evaluate(c, project, registry, { source: `a live run: ${CLAUDE_MODELS[plan.model].name}${stopped ? (m.tripped ? ', cut short' : ', cut short at the spending limit') : ''}`, built: builtChecks(made, diagnostics), before, operations, spent, followUps, requestsMade: made.filter((r) => ok({ status: r.now } as PromptOutcome)).length });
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
      keep();
    }
  } finally {
    globalThis.fetch = open;
    setAIProvider(null);
    await m.idle();
  }
  keep();
  return out;
}

/** The report of a live run: the cases as judged, then what was spent and what was not run. */
export function liveReportText(plan: LivePlan, r: LiveResult): string {
  const b = r.budget;
  const reports = r.cases.map((c) => c.report).filter((x): x is CaseReport => !!x);
  const lines = [reportText(reports, `Live evaluation: ${CLAUDE_MODELS[plan.model].name}`), '## Spending', ''];
  const s = (n: number) => (n === 1 ? '' : 's');
  const known = b.entries.filter((e) => e.usd !== null);
  const away = known.filter((e) => e.usd === 0 && e.tokensIn === null);
  lines.push(`- Limit: $${b.limitUsd.toFixed(2)}.`);
  lines.push(
    plan.reserve === 'contents'
      ? `- Set aside for each request: **the estimate by its contents** (asked for). The limit was kept by an estimate, not guaranteed.`
      : `- Set aside for each request: **the most the service's own limits let it cost**. The limit is a ceiling by those limits and the prices used${plan.fallback ? ', and by the assumption that no dearer model answers after a refusal' : ''}; no estimate of what a request holds is relied on.`,
  );
  lines.push(`- Spent, by the service's own count of what was used: $${b.knownUsd.toFixed(3)} over ${known.length - away.length} request${s(known.length - away.length)} answered.`);
  if (away.length) lines.push(`- Turned away by the service with an error, and so not charged (its billing page: "Failed requests aren't charged"): ${away.length} request${s(away.length)}. They are in the table below, to check against the invoice.`);
  if (b.unknownRequests) {
    lines.push(`- **Not known: ${b.unknownRequests} request${s(b.unknownRequests)}, at most $${b.unknownAtMostUsd.toFixed(2)}.** Each counted against the limit at what was set aside for it:`);
    for (const e of b.entries.filter((x) => x.usd === null)) lines.push(`  - ${e.label}: at most $${e.maxUsd.toFixed(2)}; ${e.note}.`);
  } else lines.push('- Not known: nothing. Every request sent reported what it used.');
  lines.push(`- In all, at most $${b.committedUsd.toFixed(2)}: within the limit.`);
  // The estimate by contents, against what the service counted: said whichever figure was set aside.
  const counted = b.entries.filter((e) => e.detail && e.tokensIn !== null);
  const past = counted.filter((e) => e.tokensIn! > e.detail!.contentsTokens);
  if (counted.length) {
    const closest = counted.reduce((x, e) => (e.tokensIn! / e.detail!.bytes > x.tokensIn! / x.detail!.bytes ? e : x));
    lines.push(
      past.length
        ? `- **The estimate by contents was wrong for ${past.length} of ${counted.length} request${s(counted.length)}**: the service counted more tokens in than it allowed.${plan.reserve === 'contents' ? ' The run stopped there.' : ' This run did not rest on it.'}`
        : `- The estimate by contents held for ${counted.length === 1 ? 'the one request' : `all ${counted.length} requests`} the service counted: never more tokens in than the estimate allowed (the most: ${closest.tokensIn!.toLocaleString('en')} tokens for a request of ${closest.detail!.bytes.toLocaleString('en')} bytes). That is what was seen, not a proof.`,
    );
  }
  lines.push(`- Requests sent: ${r.requestsSent} (the most allowed: ${plan.maxRequests}). Requests not sent: ${b.refusals.length}.`);
  for (const x of b.refusals) lines.push(`  - ${x.label}: ${x.why}`);
  lines.push(`- Prices used: those of core/ai/claude.ts, read against the provider's price list on ${PRICES_CHECKED}. What is charged is the provider's to say: the invoice for the key is the last word.`);
  if (r.notRun.length) {
    lines.push('', '## Not run', '');
    for (const n of r.notRun) lines.push(`- ${caseById(n.id).number}. ${caseById(n.id).title}: ${n.why}`);
  }
  const cut = r.cases.filter((c) => c.stopped && c.report);
  if (cut.length) {
    lines.push('', '## Cut short', '');
    for (const c of cut) lines.push(`- ${caseById(c.id).number}. ${caseById(c.id).title}: ${c.stopped} It is judged as far as it got; what was not asked is not judged.`);
  }
  lines.push('', '## Each request, as charged', '', `"By the service's limits": the most its published limits let the request cost. "By its contents": the estimate. The one set aside is in bold.`, '', "| Request | By the service's limits | By its contents (estimate) | Cost | Bytes | Tokens in | Tokens out | |", '|---|---:|---:|---:|---:|---:|---:|---|');
  for (const e of b.entries) {
    const d = e.detail;
    const cell = (which: 'limits' | 'contents', usd: number) => (d?.by === which ? `**$${usd.toFixed(usd < 1 ? 3 : 2)}**` : `$${usd.toFixed(usd < 1 ? 3 : 2)}`);
    lines.push(`| ${e.label} | ${d ? cell('limits', d.limitsUsd) : `**$${e.maxUsd.toFixed(2)}**`} | ${d ? cell('contents', d.contentsUsd) : ''} | ${e.usd === null ? 'unknown' : `$${e.usd.toFixed(3)}`} | ${d?.bytes.toLocaleString('en') ?? ''} | ${e.tokensIn?.toLocaleString('en') ?? ''} | ${e.tokensOut?.toLocaleString('en') ?? ''} | ${e.note} |`);
  }
  return `${lines.join('\n')}\n`;
}
