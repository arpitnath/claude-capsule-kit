import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { Blink } from 'blink-query';

const ROOT = resolve(import.meta.dirname, '..');
const wiring = JSON.parse(readFileSync(join(ROOT, 'templates', 'settings-hooks.json'), 'utf8'));

// Fires an event the way Claude Code does: matchers decide which hooks run.
function fire(event, input, home, cwd = home) {
  return (wiring[event] ?? [])
    .filter((g) => !g.matcher || g.matcher === '*' || new RegExp(`^(${g.matcher})$`).test(input.tool_name))
    .flatMap((g) => g.hooks)
    .map((h) => {
      const [bin, script] = h.command.split(' ');
      const r = spawnSync(bin, [join(ROOT, 'hooks', basename(script))], {
        cwd, encoding: 'utf8', input: JSON.stringify({ hook_event_name: event, session_id: 's1', ...input }),
        env: { ...process.env, HOME: home },
      });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    });
}

function home({ reader = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cck-hooks-'));
  mkdirSync(join(dir, '.claude', 'bin'), { recursive: true });
  if (reader) {
    writeFileSync(join(dir, '.claude', 'bin', 'progressive-reader'), '#!/bin/sh\n');
    chmodSync(join(dir, '.claude', 'bin', 'progressive-reader'), 0o755);
  }
  return dir;
}

function records(dir, kind) {
  const db = join(dir, '.claude', 'capsule.db');
  if (!existsSync(db)) return [];
  const blink = new Blink({ dbPath: db });
  try { return blink.search(kind); } finally { blink.close(); }
}

for (const tool_name of ['Agent', 'Task']) {
  test(`${tool_name} calls are recorded as sub-agent runs`, () => {
    const dir = home();
    fire('PostToolUse', { tool_name, tool_input: { subagent_type: 'debugger', prompt: 'trace it' }, tool_response: {} }, dir);
    const [record] = records(dir, 'subagent');
    assert.match(record?.title ?? '', /^debugger/);
  });
}

test('no hook runs for tools the kit does not handle', () => {
  const dir = home();
  for (const event of ['PreToolUse', 'PostToolUse']) {
    assert.deepEqual(fire(event, { tool_name: 'Bash', tool_input: { command: 'ls' } }, dir), []);
  }
});

test('a whole read of a large file is denied with the progressive-reader command', () => {
  const dir = home();
  const file = join(dir, 'it\'s "big".ts');
  writeFileSync(file, 'x'.repeat(60 * 1024));
  const [out] = fire('PreToolUse', { tool_name: 'Read', tool_input: { file_path: file } }, dir);
  const { permissionDecision, permissionDecisionReason } = JSON.parse(out).hookSpecificOutput;
  assert.equal(permissionDecision, 'deny');
  assert.match(permissionDecisionReason, /progressive-reader --path/);
});

for (const prefix of ['repl_', 'toolu_cc_']) {
  test(`Code Mode can read a large file from code (${prefix})`, () => {
    const dir = home();
    const file = join(dir, 'big.ts');
    writeFileSync(file, 'x'.repeat(60 * 1024));
    assert.deepEqual(fire('PreToolUse', { tool_name: 'Read', tool_use_id: `${prefix}1`, tool_input: { file_path: file } }, dir), ['']);
  });
}

test('ranged, small and image reads pass, and so does everything when the reader is not built', () => {
  const dir = home();
  const big = join(dir, 'big.ts');
  const png = join(dir, 'big.png');
  const small = join(dir, 'small.ts');
  writeFileSync(big, 'x'.repeat(60 * 1024));
  writeFileSync(png, 'x'.repeat(60 * 1024));
  writeFileSync(small, 'x');
  const read = (tool_input, at = dir) => fire('PreToolUse', { tool_name: 'Read', tool_input }, at).join('');
  assert.equal(read({ file_path: big, offset: 1, limit: 50 }), '');
  assert.equal(read({ file_path: png }), '');
  assert.equal(read({ file_path: small }), '');
  assert.equal(read({ file_path: big }, home({ reader: false })), '');
});

test('the kit does not take over worktree creation', () => {
  // A WorktreeCreate hook replaces `git worktree` and must print a path; one that does not breaks every worktree.
  assert.equal(wiring.WorktreeCreate, undefined);
});

test('every wired hook file exists, and nothing shipped points at a missing kit tool', () => {
  for (const h of Object.values(wiring).flat().flatMap((g) => g.hooks)) {
    assert.ok(existsSync(join(ROOT, 'hooks', basename(h.command.split(' ')[1]))), h.command);
  }
  const shipped = ['agents', 'skills', 'commands', 'templates', 'crew/lib', 'hooks', 'bin'];
  for (const dir of shipped) {
    for (const f of readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile())) {
      const text = readFileSync(join(f.parentPath, f.name), 'utf8');
      for (const [, path] of text.matchAll(/\.claude\/cck\/((?:tools|hooks)\/[\w/-]+\.(?:sh|js))/g)) {
        assert.ok(existsSync(join(ROOT, path)), `${f.name} points at ${path}`);
      }
    }
  }
});

test('starting a session in an old v2 project leaves its .claude folder alone', () => {
  const dir = home();
  const project = join(dir, 'project');
  const skill = join(project, '.claude', 'skills', 'mine', 'SKILL.md');
  mkdirSync(join(project, '.claude', 'skills', 'mine'), { recursive: true });
  writeFileSync(skill, 'mine');
  writeFileSync(join(project, '.claude', '.super-claude-version'), '2.4.0');
  fire('SessionStart', { source: 'startup' }, dir, project);
  assert.ok(existsSync(skill));
});

test('file reads that finish at the same moment are all recorded', async () => {
  const dir = home();
  const names = Array.from({ length: 8 }, (_, i) => `f${i}.txt`);
  await Promise.all(names.map((name) => new Promise((done) => {
    const hook = spawn('node', [join(ROOT, 'hooks', 'post-tool-use.js')], { cwd: dir, env: { ...process.env, HOME: dir }, stdio: ['pipe', 'ignore', 'inherit'] });
    hook.on('close', done);
    hook.stdin.end(JSON.stringify({ session_id: 's1', tool_name: 'Read', tool_input: { file_path: join(dir, name) }, tool_response: {} }));
  })));
  const blink = new Blink({ dbPath: join(dir, '.claude', 'capsule.db') });
  const saved = blink.db.prepare("SELECT title FROM records WHERE namespace LIKE '%/s1/files' ORDER BY title").all().map((r) => r.title);
  blink.close();
  assert.deepEqual(saved, names);
});
