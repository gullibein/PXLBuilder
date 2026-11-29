// The live evaluation run (docs/engine-architecture-proposal.md §35): cases asked of a real model, within a spending
// limit that is a guarantee. Started by a person, never by a test. Without --go it only shows the plan.
//
//   node scripts/evaluate-live.mjs                          the plan (first nine cases, $35); nothing is sent
//   node scripts/evaluate-live.mjs --cases=all --limit=60   another plan; nothing is sent
//   node scripts/evaluate-live.mjs --limit=35 --go          the run; ANTHROPIC_API_KEY must be in the environment
//
// The app's own code is loaded as the tests load it (through Vite), so the run uses the same request flow.
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
let code = 1;
try {
  const { main } = await server.ssrLoadModule('/src/evaluation/live/cli.ts');
  code = await main(process.argv.slice(2), process.env);
} finally {
  await server.close();
}
process.exit(code);
