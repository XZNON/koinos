import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { prettierBin, targetFile } from './format-file.mjs';

test('prettierBin picks the platform binary when present', () => {
  const root = path.resolve('/repo');
  const seen = [];
  const exists = (p) => (seen.push(p), true);
  assert.equal(prettierBin(root, 'linux', exists), path.join(root, 'node_modules', '.bin', 'prettier'));
  assert.equal(prettierBin(root, 'win32', exists), path.join(root, 'node_modules', '.bin', 'prettier.cmd'));
});

test('prettierBin is null when missing', () => {
  assert.equal(prettierBin('/repo', 'linux', () => false), null);
});

test('targetFile resolves relative paths against cwd', () => {
  assert.equal(targetFile('a/b.ts', path.resolve('/repo')), path.resolve('/repo', 'a/b.ts'));
  assert.equal(targetFile(undefined, '/repo'), null);
});
