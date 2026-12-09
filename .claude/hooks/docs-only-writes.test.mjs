import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDocsPath } from './docs-only-writes.mjs';

test('posix paths', () => {
  assert.equal(isDocsPath('/repo/docs/spec/a.md', '/repo'), true);
  assert.equal(isDocsPath('docs/STATUS.md', '/repo', '/repo'), true);
  assert.equal(isDocsPath('/repo/src/a.ts', '/repo'), false);
  assert.equal(isDocsPath('/repo/docsx/a.md', '/repo'), false);
  assert.equal(isDocsPath('/repo/docs', '/repo'), false);
  assert.equal(isDocsPath('/other/docs/a.md', '/repo'), false);
});

test('traversal out of docs is rejected', () => {
  assert.equal(isDocsPath('/repo/docs/../src/a.ts', '/repo'), false);
  assert.equal(isDocsPath('docs/../AGENTS.md', '/repo', '/repo'), false);
});

test('windows backslashes and drive-letter case', () => {
  const root = 'C:\\Users\\x\\koinos';
  assert.equal(isDocsPath('C:\\Users\\x\\koinos\\docs\\spec\\a.md', root), true);
  assert.equal(isDocsPath('c:\\users\\x\\koinos\\docs\\a.md', root), true);
  assert.equal(isDocsPath('docs\\a.md', root, root), true);
  assert.equal(isDocsPath('C:\\Users\\x\\koinos\\src\\a.ts', root), false);
  assert.equal(isDocsPath('D:\\Users\\x\\koinos\\docs\\a.md', root), false);
});

test('missing path is rejected', () => {
  assert.equal(isDocsPath(undefined, '/repo'), false);
});
