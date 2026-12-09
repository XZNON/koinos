import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, parseCommands } from './guard-main.mjs';

const onBranch = (b) => ({ getBranch: () => b });

function blocked(command, { branch = 'claude/1-x', agentType } = {}) {
  const r = decide({ command, cwd: '/repo', agentType }, onBranch(branch));
  assert.equal(r.block, true, `expected block: ${command}`);
  assert.ok(r.reason && !r.reason.includes('\n'));
}
function allowed(command, { branch = 'claude/1-x', agentType } = {}) {
  const r = decide({ command, cwd: '/repo', agentType }, onBranch(branch));
  assert.equal(r.block, false, `expected allow: ${command} (${r.reason})`);
}

test('parseCommands splits and respects quotes', () => {
  assert.deepEqual(parseCommands('a b && c "d && e" ; f | g'), [
    ['a', 'b'],
    ['c', 'd && e'],
    ['f'],
    ['g'],
  ]);
  assert.deepEqual(parseCommands("echo 'x; y'\nls"), [['echo', 'x; y'], ['ls']]);
});

// rule a
test('a: push with explicit main refspecs', () => {
  blocked('git push origin main');
  blocked('git push origin HEAD:main');
  blocked('git push origin feature:main');
  blocked('git push origin refs/heads/main');
  blocked('git push origin :main');
  blocked('git push origin HEAD:refs/heads/main');
});
test('a: push --all / --mirror', () => {
  blocked('git push --all origin');
  blocked('git push --mirror');
});
test('a: bare push on main branch', () => {
  blocked('git push', { branch: 'main' });
  blocked('git push origin', { branch: 'main' });
  blocked('git push origin HEAD', { branch: 'main' });
  blocked('git -C /repo push -u origin', { branch: 'main' });
});
test('a: bare push on a feature branch is allowed', () => {
  allowed('git push');
  allowed('git push origin');
});
test('unknown branch blocks bare push, HEAD push and commit', () => {
  blocked('git push', { branch: null });
  blocked('git push origin', { branch: null });
  blocked('git push origin HEAD', { branch: null });
  blocked('git push origin @', { branch: null });
  blocked('git commit -m x', { branch: null });
  blocked('git checkout - && git push');
  allowed('git push -u origin claude/1-x', { branch: null });
});
test('branch changes within a command are tracked', () => {
  blocked('git checkout main && git push');
  blocked('git switch main && git merge claude/1-x && git push');
  blocked('git checkout main && git push origin HEAD');
  blocked('git push origin @', { branch: 'main' });
  blocked('git checkout main && git commit -m x', { branch: 'claude/1-x' });
  blocked('git checkout -B main && git commit -m x', { branch: 'claude/1-x' });
  blocked('git switch -C main && git push', { branch: 'claude/1-x' });
  allowed('git checkout -b claude/9-x && git commit -m x && git push -u origin claude/9-x', {
    branch: 'main',
  });
  allowed('git switch claude/2-y && git push', { branch: 'main' });
  allowed('git switch -c claude/3-z && git commit -m x', { branch: 'main' });
});

// rule b
test('b: force pushes', () => {
  blocked('git push -f origin claude/1-x');
  blocked('git push --force origin claude/1-x');
  blocked('git push origin +claude/1-x');
  blocked('git push -fu origin claude/1-x');
  blocked('git push --force-with-lease origin main');
});
test('b: force-with-lease to non-main is allowed', () => {
  allowed('git push --force-with-lease origin claude/1-x');
  allowed('git push --force-with-lease=claude/1-x origin claude/1-x');
});

// rule c
test('c: commit on main', () => {
  blocked('git commit -m x', { branch: 'main' });
  blocked('git add . && git commit -m "x"', { branch: 'main' });
  allowed('git commit -m x');
  allowed('git checkout -b claude/2-y && git commit -m x', { branch: 'main' });
});

// rule d
test('d: gh pr merge', () => {
  blocked('gh pr merge 5');
  blocked('gh pr merge 5 --merge');
  blocked('gh pr merge 5 --squash --admin');
  blocked('gh pr merge 5 --squash', { agentType: 'implementer' });
  allowed('gh pr merge 5 --squash');
  allowed('gh pr merge 5 --squash --delete-branch');
  allowed('gh pr view 5', { agentType: 'reviewer' });
});

// rule e
test('e: deleting main', () => {
  blocked('git branch -D main');
  blocked('git branch -d main');
  blocked('git branch --delete main');
  blocked('git push origin --delete main');
  blocked('gh api -X DELETE repos/o/r/git/refs/heads/main');
  blocked('gh api --method DELETE repos/o/r/git/refs/heads/main');
  blocked('gh api -XDELETE repos/o/r/git/refs/heads/main');
  allowed('git branch -D claude/1-x');
  allowed('gh api -X DELETE repos/o/r/git/refs/heads/claude/1-x');
  allowed('gh api repos/o/r/git/refs/heads/main');
});

test('chains, prefixes, wrappers', () => {
  blocked('cd /repo && git push origin main');
  blocked('FOO=1 git push origin main');
  blocked('git fetch; git push origin main');
  blocked('git status | cat\ngit push origin main');
  blocked('git -C /repo push origin main');
  blocked('bash -c "git push origin main"');
  blocked('git push origin main 2>&1');
  allowed('git fetch && git push -u origin claude/1-x');
});

test('quoted mentions are not commands', () => {
  allowed('echo "git push origin main"');
  allowed("echo 'git push --force origin main' && ls");
  allowed('git commit -m "never git push origin main"');
  allowed('gh pr create --title "x" --body "do not gh pr merge"');
});

test('other allowed commands', () => {
  allowed('git pull --ff-only', { branch: 'main' });
  allowed('git fetch origin', { branch: 'main' });
  allowed('git checkout -b claude/1-x origin/main', { branch: 'main' });
  allowed('git push -u origin claude/1-workflow-setup');
  allowed('gh pr create --fill');
  allowed('pnpm test');
  allowed('');
});
