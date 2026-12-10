// Dev-only live check of POST /gateway/v1/systemone (S4c, ruling 8 on #23). Never shipped in an image.
// Usage: KOINOS_SERVICE_TOKEN=... node scripts/probe-systemone.mjs --workspace <uuid> [--url http://localhost:3000] [--route judgments.default]
// Posts one fixed, non-sensitive question and prints only route, model, fallback_used, label and p per
// id, cost_microusd and latency_ms. It never prints the token, a key or any environment value.
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const workspace = arg('workspace');
if (!workspace) {
  console.error('missing --workspace <uuid>');
  process.exit(2);
}
const token = process.env.KOINOS_SERVICE_TOKEN;
if (!token) {
  console.error('KOINOS_SERVICE_TOKEN is not set');
  process.exit(2);
}
const base = arg('url', 'http://localhost:3000').replace(/\/+$/, '');

const res = await fetch(`${base}/gateway/v1/systemone`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  body: JSON.stringify({
    workspace_id: workspace,
    route: arg('route', 'judgments.default'),
    questions: [
      {
        id: 'probe',
        prompt:
          'Answer using only this sentence. Sentence: "The sky on a clear day is blue." Is the sky blue on a clear day?',
        options: ['yes', 'no'],
      },
    ],
  }),
});
const body = await res.json().catch(() => null);
if (!res.ok || !body) {
  console.error(`status ${res.status}`, body?.error?.code ?? '');
  process.exit(1);
}
console.log(`route ${body.route}`);
console.log(`model ${body.model}`);
console.log(`fallback_used ${body.fallback_used}`);
for (const a of body.answers) console.log(`${a.id}: label ${a.label} p ${a.p}`);
console.log(`cost_microusd ${body.cost_microusd}`);
console.log(`latency_ms ${body.latency_ms}`);
