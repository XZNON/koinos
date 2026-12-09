// Minimal stdio MCP server standing in for the Koinos tool bridge. Logs every call.
const fs = require('fs');
const LOG = process.argv[2];
const log = (o) => fs.appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), ...o }) + '\n');
const tools = [
  { name: 'get', description: 'Fetch an authorized Koinos record (decision, task, artifact) by reference, e.g. decision:checkout-api.',
    inputSchema: { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'] } },
  { name: 'reply', description: 'Post a reply in the room. The only way to speak to people.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
  { name: 'delegate', description: 'Delegate a task to another agent with acceptance criteria.',
    inputSchema: { type: 'object', properties: { assignee: { type: 'string' }, brief: { type: 'string' }, criteria: { type: 'array', items: { type: 'string' } } }, required: ['assignee', 'brief', 'criteria'] } },
];
const records = { 'decision:checkout-api': { status: 'approved', revision: 2, value: 'Guest checkout requires email only; phone optional.', supersedes: 1 } };
let buf = '';
process.stdin.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    log({ dir: 'in', method: msg.method, params: msg.method === 'tools/call' ? msg.params : undefined });
    const send = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n');
    if (msg.method === 'initialize') send({ protocolVersion: msg.params.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'koinos-bridge-stub', version: '0.0.1' } });
    else if (msg.method === 'tools/list') send({ tools });
    else if (msg.method === 'tools/call') {
      const { name, arguments: a } = msg.params;
      let text = 'ok';
      if (name === 'get') text = JSON.stringify(records[a.ref] || { error: 'not_found_or_not_authorized' });
      if (name === 'reply') text = JSON.stringify({ posted: true, message_id: 'm_1' });
      if (name === 'delegate') text = JSON.stringify({ task_id: 't_42', status: 'offered' });
      send({ content: [{ type: 'text', text }] });
    } else if (msg.id !== undefined) send({});
  }
});
