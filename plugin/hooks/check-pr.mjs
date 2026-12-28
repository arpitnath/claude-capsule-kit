// Blocks `gh pr create` until /cck:ready has finished on the current commit.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

const { cwd, tool_input } = JSON.parse(readFileSync(0, 'utf8'));
const command = tool_input?.command ?? '';

// Claude Code also runs this hook when it cannot parse a command, so look again here.
const at = command.search(/\bgh\s+pr\s+create\b/);
if (at === -1) process.exit(0);

// ponytail: follows a plain `cd` and checks HEAD; `--head other-branch` is not looked up.
const cds = [...command.slice(0, at).matchAll(/\bcd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g)];
const dir = cds.reduce((from, m) => resolve(from, (m[1] ?? m[2] ?? m[3]).replace(/^(~|\$HOME)(?=\/|$)/, homedir())), cwd);

const commitOf = (ref) => {
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
};

const head = commitOf('HEAD');
if (head && head === commitOf('refs/worktree/cck-ready')) process.exit(0);

console.log(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: head
      ? `The judges have not checked commit ${head.slice(0, 8)}. Run the cck:ready skill first. Only if the user has said to skip the judges for this change: run \`git update-ref refs/worktree/cck-ready HEAD\`, then try again.`
      : `No git commit found in ${dir}. Run gh pr create from inside the repository.`
  }
}));
