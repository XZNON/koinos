// Compose healthcheck: `node dist/healthcheck.js /readyz` exits 0 only on HTTP 200 (12 §1).
const target = process.argv[2] ?? '/healthz';
const port = process.env.PORT ?? '3000';

try {
  const res = await fetch(`http://127.0.0.1:${port}${target}`, {
    signal: AbortSignal.timeout(4000),
  });
  process.exit(res.status === 200 ? 0 : 1);
} catch {
  process.exit(1);
}
