// The v5 plugin's PR check: `gh pr create` waits until /cck:ready finished on this exact commit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hook = fileURLToPath(new URL('../plugin/hooks/check-pr.mjs', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'cck-pr-'));
const repo = join(root, 'my repo');
mkdirSync(repo);
process.on('exit', () => rmSync(root, { recursive: true, force: true }));

const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo });
const commit = () => git('commit', '-q', '--allow-empty', '-m', 'x');
const passed = () => git('update-ref', 'refs/worktree/cck-ready', 'HEAD');
const reason = (command, cwd = repo) => {
  const out = execFileSync('node', [hook], { input: JSON.stringify({ cwd, tool_input: { command } }), encoding: 'utf8' });
  if (!out) return null;
  const { permissionDecision, permissionDecisionReason } = JSON.parse(out).hookSpecificOutput;
  assert.equal(permissionDecision, 'deny');
  return permissionDecisionReason;
};

test('blocks until the judges pass this commit, and again after a new commit', () => {
  git('init', '-q');
  commit();
  assert.match(reason('gh pr create --fill'), /have not checked commit/);
  passed();
  assert.equal(reason('gh pr create --fill'), null);
  commit();
  assert.match(reason('gh pr create --fill'), /have not checked commit/);
});

test('looks in the folder the command changes to', () => {
  assert.match(reason(`cd "${repo}" && gh pr create`, root), /have not checked commit/);
  passed();
  assert.equal(reason(`cd "${repo}" && gh pr create`, root), null);
  assert.equal(reason('cd "my repo"; git push && gh pr create', root), null);
  assert.match(reason('gh pr create', root), /No git commit found/);
});

test('leaves every other command alone', () => {
  commit();
  assert.equal(reason('gh pr view 12'), null);
  assert.equal(reason('git push'), null);
});
