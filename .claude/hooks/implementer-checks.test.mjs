import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runChecks } from './implementer-checks.mjs';

const recorder = (failing = {}) => {
  const calls = [];
  const run = (name) => {
    calls.push(name);
    return name in failing
      ? { status: 1, output: failing[name] }
      : { status: 0, output: '' };
  };
  return { calls, run };
};

test('runs existing scripts in order', () => {
  const { calls, run } = recorder();
  const r = runChecks({ scripts: { 'test:unit': 'x', lint: 'x', typecheck: 'x', build: 'x' } }, run);
  assert.equal(r.code, 0);
  assert.deepEqual(calls, ['typecheck', 'lint', 'test:unit']);
});

test('skips missing scripts and passes with none', () => {
  const { calls, run } = recorder();
  assert.equal(runChecks({ scripts: { build: 'x' } }, run).code, 0);
  assert.equal(runChecks({}, run).code, 0);
  assert.deepEqual(calls, []);
});

test('stops at first failure with last 40 lines', () => {
  const out = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n');
  const { calls, run } = recorder({ lint: out });
  const r = runChecks({ scripts: { typecheck: 'x', lint: 'x', 'test:unit': 'x' } }, run);
  assert.equal(r.code, 2);
  assert.deepEqual(calls, ['typecheck', 'lint']);
  assert.match(r.message, /pnpm -s run lint failed/);
  assert.ok(r.message.includes('line 99'));
  assert.ok(!r.message.includes('line 59\n'));
  assert.ok(r.message.includes('line 60'));
});
