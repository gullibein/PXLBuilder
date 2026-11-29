/**
 * The command a person starts a live run with (scripts/evaluate-live.mjs loads this). By default it only shows the
 * plan and sends nothing. It sends only when told to go, with a limit, and with a key in the environment.
 *
 *   node scripts/evaluate-live.mjs                              the plan for the first nine cases; nothing is sent
 *   node scripts/evaluate-live.mjs --cases=all --limit=60       the plan for all nineteen under another limit
 *   node scripts/evaluate-live.mjs --rehearse                   the whole run against a stand-in on this machine:
 *                                                               no model asked, no key needed, nothing spent
 *   node scripts/evaluate-live.mjs --preflight                  the check before a run, and no more: is the key accepted,
 *                                                               may it use the models, does the service name the limits
 *                                                               the spending limit rests on. No request for an answer.
 *   node scripts/evaluate-live.mjs --limit=35 --go              the run (ANTHROPIC_API_KEY must be set); the same check first
 *   … --with-fallback                                           let another model answer after a refusal, as the app does
 *   … --reserve=contents                                        set aside the estimate by a request's contents, not the
 *                                                               most the service's limits allow (not a guarantee)
 *
 * The key is read from the environment and handed to the connection. It is never an argument (arguments are kept
 * in a shell's history and shown in process lists), and it is never printed or written.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isClaudeModel } from '../../core/ai/claude';
import { componentRegistry } from '../../core/components/builtin';
import { withoutKeys } from '../../editor/ai/diagnostics';
import { CASES } from '../cases';
import { preflight } from './preflight';
import { liveClaude, QUICK, realFetch, SERVICE } from './provider';
import { planText, runLive, type LivePlan } from './run';

const arg = (argv: string[], name: string): string | undefined => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

export async function main(argv: string[], env: Record<string, string | undefined>, say: (line: string) => void = console.log): Promise<number> {
  const which = arg(argv, 'cases') ?? 'first';
  const caseIds = which === 'first' ? CASES.filter((c) => c.firstRun).map((c) => c.id) : which === 'all' ? CASES.map((c) => c.id) : which.split(',');
  const unknown = caseIds.filter((id) => !CASES.some((c) => c.id === id));
  if (unknown.length) {
    say(`No such case: ${unknown.join(', ')}. The cases: ${CASES.map((c) => c.id).join(', ')}.`);
    return 2;
  }
  const model = arg(argv, 'model') ?? 'claude-opus-5-5';
  if (!isClaudeModel(model)) {
    say(`No price is known here for the model "${model}", so a run with it cannot be given a limit.`);
    return 2;
  }
  const limit = Number(arg(argv, 'limit') ?? NaN);
  const reserve = arg(argv, 'reserve') ?? 'limits';
  if (reserve !== 'limits' && reserve !== 'contents') {
    say(`--reserve is "limits" (the most the service's limits let a request cost; when not said) or "contents" (the estimate).`);
    return 2;
  }
  // A rehearsal: the same run, asked of a stand-in on this machine (scripts/evaluate-live.mjs starts it).
  const rehearsal = argv.includes('--rehearse');
  const go = argv.includes('--go') || rehearsal;
  // The check before a run, by itself: nothing that costs is sent.
  const checkOnly = argv.includes('--preflight') && !go;
  const plan: LivePlan = { caseIds, model, limitUsd: limit > 0 ? limit : 35, maxRequests: Number(arg(argv, 'max-requests') ?? 60), requestMinutes: 25, fallback: argv.includes('--with-fallback'), reserve: reserve === 'contents' ? 'contents' : 'limits' };
  say(planText(plan));
  say('');
  if (!go && !checkOnly) {
    say(`Nothing was sent.${limit > 0 ? '' : ' (No --limit was given: the plan above is shown for $35.)'} To run it: the same command with --limit=<dollars> --go, and ANTHROPIC_API_KEY set in the environment.`);
    return 0;
  }
  if (!(limit > 0) && !rehearsal && !checkOnly) {
    say('Not started: a run needs --limit=<dollars>.');
    return 2;
  }
  const standIn = rehearsal ? (env.PXL_REHEARSAL_URL ?? '') : null;
  if (standIn !== null && !/^http:\/\/127\.0\.0\.1:\d+$/.test(standIn)) {
    say('Not started: a rehearsal is started with node scripts/evaluate-live.mjs --rehearse, which runs its stand-in on this machine.');
    return 2;
  }
  // (A rehearsal has no key: what it sends in a key's place is not one.)
  const apiKey = standIn !== null ? 'rehearsal-no-key' : env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    say('Not started: ANTHROPIC_API_KEY is not set in the environment.');
    return 2;
  }
  if (standIn !== null) say(`A REHEARSAL. No model is asked: a stand-in on this machine (${standIn}) answers every request the same way, with made-up counts of what was used. No key is used and nothing is spent. The amounts below are arithmetic on those made-up counts; the cases are judged on games the stand-in did not build.`);
  else {
    say(`Requests, and the key with them, go to ${SERVICE} and nowhere else.`);
    if (env.ANTHROPIC_BASE_URL && env.ANTHROPIC_BASE_URL.replace(/\/$/, '') !== SERVICE) say('(ANTHROPIC_BASE_URL is set in the environment to somewhere else. A run does not use it.)');
  }
  // (Refuses inside the test runner.)
  const inner = realFetch();
  // Before anything that costs: what the service itself says of the models.
  say('The check before the run (a question about each model; no model is run for it):');
  const checked = await preflight({ apiKey, inner, models: [model, QUICK], ...(standIn !== null ? { baseURL: standIn } : {}) });
  for (const line of checked.lines) say(`  ${withoutKeys(line)}`);
  if (!checked.ok) {
    say('Not started: no request for an answer was sent, and nothing was spent.');
    return 2;
  }
  if (checkOnly) {
    say('The check only: no request for an answer was sent, and nothing was spent. To run: the same command with --limit=<dollars> --go.');
    return 0;
  }
  const dir = join('docs', 'evaluation', 'runs', `${standIn !== null ? 'rehearsal-' : ''}${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}-${model}`);
  mkdirSync(dir, { recursive: true });
  say(`Started. Kept in ${dir}.`);
  const result = await runLive(plan, { inner, connect: (metered) => liveClaude({ apiKey, fetch: metered, model, fallback: plan.fallback, ...(standIn !== null ? { baseURL: standIn } : {}) }) }, componentRegistry, { write: (name, text) => writeFileSync(join(dir, name), name === 'report.md' && standIn !== null ? `> A REHEARSAL, not a run. No model was asked: a stand-in on this machine answered every request the same way, with\n> made-up counts of what was used. Nothing was spent, and the games below were not built by a model.\n\n${text}` : text), say });
  say('');
  say(`Done: ${result.cases.filter((c) => c.report).length} case${result.cases.filter((c) => c.report).length === 1 ? '' : 's'} judged, ${result.notRun.length} not run. ${result.budget.line()}. The report: ${join(dir, 'report.md')}`);
  return 0;
}
