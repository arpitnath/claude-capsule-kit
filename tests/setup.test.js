// Runs the real CLI against a throwaway HOME. npm is stubbed and Go is hidden, so no network or builds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const CLI = resolve(import.meta.dirname, '..', 'bin', 'cck.js');

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), 'cck-'));
  const bin = join(home, 'fakebin');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'node'));
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, 'npm'), 0o755);
  const claude = join(home, '.claude');
  const put = (path, text) => {
    mkdirSync(dirname(join(claude, path)), { recursive: true });
    writeFileSync(join(claude, path), text);
  };
  const run = (command, expected = 0) => {
    const r = spawnSync(process.execPath, [CLI, command], {
      cwd: home, encoding: 'utf8', env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` },
    });
    assert.equal(r.status, expected, r.stderr);
    return r.stdout;
  };
  const at = (path) => join(claude, path);
  const read = (path) => readFileSync(at(path), 'utf8');
  return { put, run, at, read, settings: () => JSON.parse(read('settings.json')) };
}

const hook = (command) => ({ hooks: [{ type: 'command', command }] });
const commandsIn = (settings) => Object.values(settings.hooks ?? {}).flat().flatMap((g) => g.hooks.map((h) => h.command));

test('setup keeps the user\'s hooks on events the kit also uses, and does not duplicate its own', () => {
  const s = sandbox();
  s.put('settings.json', JSON.stringify({ hooks: {
    SessionStart: [hook('echo mine')],
    PreToolUse: [hook('bash $HOME/.claude/hooks/my-guard.sh')],
  } }));
  s.run('setup');
  s.run('setup');
  const commands = commandsIn(s.settings());
  assert.ok(commands.includes('echo mine'));
  assert.ok(commands.includes('bash $HOME/.claude/hooks/my-guard.sh'));
  assert.equal(commands.filter((c) => c.includes('session-start.js')).length, 1);
});

test('setup removes hooks registered by older kit versions', () => {
  const s = sandbox();
  s.put('settings.json', JSON.stringify({ hooks: {
    WorktreeCreate: [hook('node $HOME/.claude/cck/hooks/worktree-lifecycle.js')],
    SessionStart: [hook('bash .claude/hooks/session-start.sh')],
  } }));
  s.run('setup');
  assert.equal(s.settings().hooks.WorktreeCreate, undefined);
  assert.ok(!commandsIn(s.settings()).includes('bash .claude/hooks/session-start.sh'));
});

test('setup stops, changing nothing, when settings.json is not valid JSON', () => {
  const s = sandbox();
  s.put('settings.json', '{ "model": "opus", }');
  s.run('setup', 1);
  assert.equal(s.read('settings.json'), '{ "model": "opus", }');
  assert.ok(!existsSync(s.at('cck')));
});

test('setup keeps a custom statusline', () => {
  const s = sandbox();
  s.put('settings.json', JSON.stringify({ statusLine: { type: 'command', command: 'my-line' } }));
  s.run('setup');
  assert.equal(s.settings().statusLine.command, 'my-line');
});

test('skills added through the kit\'s symlink survive an upgrade and a teardown', () => {
  const s = sandbox();
  s.run('setup');
  s.put('skills/mine/SKILL.md', 'mine');
  s.run('setup');
  assert.equal(s.read('skills/mine/SKILL.md'), 'mine');
  s.run('teardown');
  assert.equal(s.read('skills/mine/SKILL.md'), 'mine');
  assert.ok(!existsSync(s.at('skills/debug')));
});

test('an existing skills folder is kept and the kit links into it', () => {
  const s = sandbox();
  s.put('skills/mine/SKILL.md', 'mine');
  s.put('skills/debug/SKILL.md', 'my debug');
  s.run('setup');
  assert.equal(s.read('skills/mine/SKILL.md'), 'mine');
  assert.equal(s.read('skills/debug/SKILL.md'), 'my debug');
  assert.equal(readlinkSync(s.at('skills/workflow')), s.at('cck/skills/workflow'));
  s.run('teardown');
  assert.equal(s.read('skills/mine/SKILL.md'), 'mine');
  assert.throws(() => lstatSync(s.at('skills/workflow')));
});

test('CLAUDE.md edits are backed up on upgrade; a user\'s own CLAUDE.md survives teardown', () => {
  const s = sandbox();
  s.run('setup');
  s.put('CLAUDE.md', s.read('CLAUDE.md') + '\nmy rule\n');
  s.run('setup');
  assert.match(s.read('CLAUDE.md.cck-backup'), /my rule/);

  const own = sandbox();
  own.put('CLAUDE.md', 'all mine');
  own.put('bin/my-tool', 'x');
  own.run('setup');
  own.run('teardown');
  assert.equal(own.read('CLAUDE.md'), 'all mine');
  assert.ok(existsSync(own.at('bin/my-tool')));
});

test('setup run from the home folder does not suggest deleting ~/.claude', () => {
  const s = sandbox();
  s.put('capsule.db', '');
  assert.doesNotMatch(s.run('setup'), /Migration note|rm -rf/);
});
