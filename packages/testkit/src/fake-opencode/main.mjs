// A stand-in for OpenCode 2.0.23 as the supervisor drives it (08 section 3):
//   serve --hostname 127.0.0.1 --port N   an HTTP server behind Basic auth (OPENCODE_SERVER_PASSWORD);
//                                         GET /api/mcp reports `koinos` pending, then connected
//   run --server URL --format json --model koinos/<route> "<prompt>"
//                                         the client; it needs OPENCODE_PASSWORD and a connected server
// The client reads only its environment, talks to /mcp and /gateway with KOINOS_RUN_TOKEN, prints JSON
// events and exits with a scripted code. The prompt can carry a marker to script a failure:
//   [fake:exit=N]   exit N after the reply
//   [fake:noreply]  exit 0 without calling reply
//   [fake:hang]     contact the bridge, then wait for a signal
//   [fake:silent]   never contact the bridge, wait for a signal
//   [fake:delegate=<json>]  call delegate with this input (snake_case), then reply
//   [fake:ask=<json>]       call ask with this input (snake_case) before the reply
//   [fake:report=<json>]    call report with this input and do not reply (attempt runs)
//   [fake:say=<text>]       print an assistant text event with this text (OpenCode's JSON shape)
//   [fake:checkpoint=<json>] call checkpoint with this input (snake_case) before the other steps
//   [fake:dump-env] print the names of the environment variables (never values)
import { createServer } from 'node:http';

const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const basic = (password) => `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;

if (args[0] === 'serve') {
  const password = process.env.OPENCODE_SERVER_PASSWORD;
  if (!password) process.exit(2);
  const startedAt = Date.now();
  const server = createServer((req, res) => {
    if (req.headers.authorization !== basic(password)) return res.writeHead(401).end();
    const age = Date.now() - startedAt;
    const body = (data) => JSON.stringify({ location: {}, data });
    res.setHeader('content-type', 'application/json');
    if (!req.url?.startsWith('/api/mcp')) return res.writeHead(404).end();
    if (age < 60) return res.writeHead(503).end(JSON.stringify({ error: 'service_starting' }));
    if (age < 120) return res.writeHead(200).end(body([]));
    const status = age < 200 ? 'pending' : 'connected';
    res.writeHead(200).end(body([{ name: 'koinos', status: { status } }]));
  });
  server.listen(Number(flag('--port') ?? 0), '127.0.0.1', () => {
    process.stdout.write(`server listening on http://127.0.0.1:${server.address().port}\n`);
  });
  await new Promise(() => {});
}
if (args[0] !== 'run' || !args.includes('--server')) process.exit(4);
{
  // The client must find the tools registered before it sends anything (the point of #126).
  const password = process.env.OPENCODE_PASSWORD;
  const res = await fetch(
    `${flag('--server')}/api/mcp?directory=${encodeURIComponent(process.cwd())}`,
    {
      headers: { authorization: basic(password ?? '') },
    },
  ).catch(() => null);
  const body = res?.ok ? await res.json() : null;
  const connected = body?.data?.some(
    (m) => m.name === 'koinos' && m.status?.status === 'connected',
  );
  if (!connected) process.exit(3);
}
const model = (args[args.indexOf('--model') + 1] ?? '').replace(/^koinos\//, '');
const prompt = args[args.length - 1] ?? '';
const marker = (name) => new RegExp(`\\[fake:${name}(?:=(\\d+))?\\]`).exec(prompt);
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

const token = process.env.KOINOS_RUN_TOKEN;
const mcpUrl = process.env.KOINOS_MCP_URL;
const gatewayUrl = process.env.KOINOS_GATEWAY_URL;

if (marker('dump-env')) emit({ type: 'env', keys: Object.keys(process.env).sort() });

async function rpc(method, params, id) {
  const res = await fetch(mcpUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  if (!res.ok) throw new Error(`mcp ${method} -> ${res.status}`);
  return res.json();
}

async function main() {
  if (marker('silent')) {
    await new Promise(() => setInterval(() => {}, 1000));
  }
  await rpc(
    'initialize',
    {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'fake-opencode', version: '0' },
    },
    1,
  );
  await rpc('tools/list', {}, 2);
  await rpc('tools/call', { name: 'get', arguments: { ref: 'context' } }, 3);
  emit({ type: 'step', name: 'context' });
  const say = /\[fake:say=([^\]]*)\]/.exec(prompt);
  if (say?.[1]) emit({ type: 'text', part: { type: 'text', text: say[1] } });
  const checkpoint = /\[fake:checkpoint=(\{.*?\})\]/s.exec(prompt);
  if (checkpoint?.[1]) {
    const out = await rpc(
      'tools/call',
      { name: 'checkpoint', arguments: JSON.parse(checkpoint[1]) },
      7,
    );
    emit({ type: 'step', name: 'checkpoint', result: out.result?.structuredContent });
  }
  if (marker('hang')) {
    await new Promise(() => setInterval(() => {}, 1000));
  }
  const res = await fetch(`${gatewayUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      model,
      stream: true,
      temperature: 0.7,
      messages: [{ role: 'user', content: 'answer' }],
    }),
  });
  if (!res.ok) throw new Error(`gateway -> ${res.status}`);
  let text = '';
  let usage;
  let buffer = '';
  for await (const part of res.body) {
    buffer += Buffer.from(part).toString();
    let i = buffer.indexOf('\n\n');
    while (i >= 0) {
      const line = buffer.slice(0, i).replace(/^data: /, '');
      buffer = buffer.slice(i + 2);
      i = buffer.indexOf('\n\n');
      if (line === '[DONE]') continue;
      const json = JSON.parse(line);
      text += json.choices?.[0]?.delta?.content ?? '';
      if (json.usage)
        usage = { input: json.usage.prompt_tokens, output: json.usage.completion_tokens };
    }
  }
  if (usage) emit({ type: 'usage', usage });
  const delegate = /\[fake:delegate=(\{.*\})\]/s.exec(prompt);
  if (delegate?.[1]) {
    const out = await rpc(
      'tools/call',
      { name: 'delegate', arguments: JSON.parse(delegate[1]) },
      5,
    );
    emit({ type: 'step', name: 'delegate', result: out.result?.structuredContent });
  }
  const ask = /\[fake:ask=(\{.*?\})\]/s.exec(prompt);
  if (ask?.[1]) {
    const out = await rpc('tools/call', { name: 'ask', arguments: JSON.parse(ask[1]) }, 7);
    emit({ type: 'step', name: 'ask', result: out.result?.structuredContent });
  }
  // A delegating prompt may carry the child's report marker inside its JSON; it is not ours.
  const report = delegate ? null : /\[fake:report=(\{.*?\})\]/s.exec(prompt);
  if (report?.[1]) {
    const out = await rpc('tools/call', { name: 'report', arguments: JSON.parse(report[1]) }, 6);
    emit({ type: 'step', name: 'report', result: out.result?.structuredContent });
  }
  if (!marker('noreply') && !report) {
    await rpc('tools/call', { name: 'reply', arguments: { body: text } }, 4);
    emit({ type: 'step', name: 'reply' });
  }
  const exit = marker('exit');
  process.exit(exit?.[1] ? Number(exit[1]) : 0);
}

main().catch(() => process.exit(1));
