// The live evaluation run (docs/engine-architecture-proposal.md §35, §36): cases asked of a real model, within a
// spending limit. Started by a person, never by a test. Without --go it only shows the plan.
//
//   node scripts/evaluate-live.mjs                          the plan (first nine cases, $35); nothing is sent
//   node scripts/evaluate-live.mjs --cases=all --limit=60   another plan; nothing is sent
//   node scripts/evaluate-live.mjs --rehearse               the whole run against a stand-in on this machine: no
//                                                           model is asked, no key is needed, nothing is spent
//   node scripts/evaluate-live.mjs --preflight              the check before a run, and no more (the key is needed;
//                                                           no request for an answer is sent, nothing is spent)
//   node scripts/evaluate-live.mjs --limit=35 --go          the run; ANTHROPIC_API_KEY must be in the environment
//
// The app's own code is loaded as the tests load it (through Vite), so the run uses the same request flow.
import { createServer } from 'vite';
import { startStandIn } from './evaluate-live-standin.mjs';

const args = process.argv.slice(2);
const standIn = args.includes('--rehearse') ? await startStandIn() : null;
// (A rehearsal is given no key at all: the one in the environment, if there is one, is not passed on.)
const env = standIn ? { ...process.env, ANTHROPIC_API_KEY: undefined, PXL_REHEARSAL_URL: standIn.url } : process.env;
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
let code = 1;
try {
  const { main } = await server.ssrLoadModule('/src/evaluation/live/cli.ts');
  code = await main(args, env);
  if (standIn) console.log(`The stand-in answered ${standIn.seen.length} request${standIn.seen.length === 1 ? '' : 's'} (${standIn.seen.filter((r) => r.method === 'GET').length} about a model, ${standIn.seen.filter((r) => r.method === 'POST').length} for an answer). No model was asked.`);
} finally {
  await server.close();
  await standIn?.close();
}
process.exit(code);
