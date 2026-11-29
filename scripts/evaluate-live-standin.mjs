// A stand-in for the service, on this machine only, for a rehearsal of the live evaluation run
// (node scripts/evaluate-live.mjs --rehearse). It answers every request for an answer from a script, with made-up
// counts of what was used. No model is asked and nothing is spent. It listens on 127.0.0.1 and nowhere else.
import { createServer } from 'node:http';

const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

/** Starts the stand-in. `seen`: what reached it (never a header: the key is one). */
export async function startStandIn() {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let b = {};
      try {
        b = JSON.parse(body);
      } catch {
        // (Answered as not found, below.)
      }
      seen.push({ method: req.method, url: req.url, model: b.model, bytes: Buffer.byteLength(body) });
      // What the service says of a model (the check before a run).
      const about = req.method === 'GET' ? /^\/v1\/models\/([\w.-]+)$/.exec(req.url ?? '') : null;
      if (about) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'model', id: about[1], display_name: about[1], created_at: '2026-01-01T00:00:00Z', max_input_tokens: 1_000_000, max_tokens: 128_000 }));
        return;
      }
      if (req.method !== 'POST' || !/\/v1\/messages(\?|$)/.test(req.url ?? '')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'The stand-in answers only requests for an answer.' } }));
        return;
      }
      const quick = b.model === 'claude-haiku-5-5';
      // The quick model's few lines; or a reply in the app's reply format that changes nothing in the game.
      const text = quick ? 'A rehearsal: the stand-in thinks aloud.' : JSON.stringify({ kind: 'answer', message: 'A rehearsal: the stand-in answered, and changed nothing.', changes: [], operations: [], needCode: null, starter: null });
      const wrote = quick ? 0 : 40_000;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(ev('message_start', { message: { id: `msg_${seen.length}`, type: 'message', role: 'assistant', model: b.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: quick ? 300 : 2_000, output_tokens: 1, cache_creation_input_tokens: wrote, cache_read_input_tokens: 0, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: wrote }, inference_geo: 'global' } } }));
      res.write(ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }));
      res.write(ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text } }));
      res.write(ev('content_block_stop', { index: 0 }));
      res.write(ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: quick ? 40 : 900 } }));
      res.end(ev('message_stop', {}));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise((resolve) => server.close(resolve)) };
}
