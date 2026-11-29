/**
 * The command a person starts a live run with (scripts/evaluate-live.mjs loads this). By default it only shows the
 * plan and sends nothing. It sends only when told to go, with a limit, and with a key in the environment.
 *
 *   node scripts/evaluate-live.mjs                              the plan for the first nine cases; nothing is sent
 *   node scripts/evaluate-live.mjs --cases=all --limit=60       the plan for all nineteen under another limit
 *   node scripts/evaluate-live.mjs --limit=35 --go              the run (ANTHROPIC_API_KEY must be set)
 *   … --with-fallback                                           let another model answer after a refusal, as the app does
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
import { liveClaude, realFetch } from './provider';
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
  const go = argv.includes('--go');
  const plan: LivePlan = { caseIds, model, limitUsd: limit > 0 ? limit : 35, maxRequests: Number(arg(argv, 'max-requests') ?? 60), requestMinutes: 25, fallback: argv.includes('--with-fallback') };
  say(planText(plan));
  say('');
  if (!go) {
    say(`Nothing was sent.${limit > 0 ? '' : ' (No --limit was given: the plan above is shown for $35.)'} To run it: the same command with --limit=<dollars> --go, and ANTHROPIC_API_KEY set in the environment.`);
    return 0;
  }
  if (!(limit > 0)) {
    say('Not started: a run needs --limit=<dollars>.');
    return 2;
  }
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    say('Not started: ANTHROPIC_API_KEY is not set in the environment.');
    return 2;
  }
  // (Refuses inside the test runner.)
  const inner = realFetch();
  const dir = join('docs', 'evaluation', 'runs', `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}-${model}`);
  mkdirSync(dir, { recursive: true });
  say(`Started. Kept in ${dir}.`);
  const result = await runLive(plan, { inner, connect: (metered) => liveClaude({ apiKey, fetch: metered, model, fallback: plan.fallback }) }, componentRegistry, { write: (name, text) => writeFileSync(join(dir, name), text), say });
  // (Searched for a key like everything else the run writes; none is ever in it.)
  writeFileSync(join(dir, 'spending.json'), withoutKeys(JSON.stringify({ limitUsd: result.budget.limitUsd, knownUsd: result.budget.knownUsd, unknownRequests: result.budget.unknownRequests, unknownAtMostUsd: result.budget.unknownAtMostUsd, requests: result.budget.entries, notSent: result.budget.refusals }, null, 1)));
  say('');
  say(`Done: ${result.cases.filter((c) => c.report).length} case${result.cases.filter((c) => c.report).length === 1 ? '' : 's'} judged, ${result.notRun.length} not run. ${result.budget.line()}. The report: ${join(dir, 'report.md')}`);
  return 0;
}
