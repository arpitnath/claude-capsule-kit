---
name: ready
description: Checks a finished change before its pull request. Two judges look for bugs, proven ones are fixed, and the user gets a short list and reads the code. Use when the work on a branch is done, before opening a pull request, or when `gh pr create` was blocked by cck.
---

# Ready

Run this once, when the whole change is finished. The user reads the code after this, so the aim is that what they read has already been checked.

If the user says to skip the judges, run `git update-ref refs/worktree/cck-ready HEAD`, say that you skipped them, and stop.

## 1. Prepare

- Everything must be committed: `git status --porcelain` is empty. If it is not, ask the user what to do with what is left.
- Base branch: the one the pull request will go into. Use `git symbolic-ref --short refs/remotes/origin/HEAD` if the user has not named one.
- Make the temporary folder and note its path:

```bash
root="$(git rev-parse --show-toplevel)"; tmp="$(mktemp -d)"
cp -Rc "$root" "$tmp/code" 2>/dev/null || { rm -rf "$tmp/code"; cp -R "$root" "$tmp/code"; }
rm -rf "$tmp/code/.git"
git diff "<base>...HEAD" > "$tmp/change.diff"; git diff --stat "<base>...HEAD" > "$tmp/files.txt"
echo "$tmp"
```

- Write `$tmp/BRIEF.md`, under 200 words: what the change is for, what must keep working, who uses it. Do not say what you are unsure about, how you built it or what you already tested. The judges should not inherit your view.
- Find the command that runs one test file.

## 2. Judge

Start both agents in one message, and change nothing in the repository until both are back:

- `cck:judge`: give it the repository path, `change.diff`, `files.txt` and `BRIEF.md`.
- `cck:prover`: give it `$tmp/code`, `change.diff`, `files.txt`, `BRIEF.md`, and the test command as run from `$tmp/code`.

## 3. Prove

Their reports are claims, not facts.

- For each finding from `cck:judge`, try to write a test that fails because of it.
- For each finding `cck:prover` calls proven, run its test yourself and read the failure.

A finding is **proven** only when you have seen its test fail for the stated reason.

## 4. Fix, one round

Fix a finding only when all of these hold. The rest go to the user as they are.

- It is proven.
- This change introduced it.
- It can happen in ordinary use, or it loses data or shows one person's data to another.
- The fix does not change how the product is meant to behave.

Bring its test into the project first, in the project's own style, and see it fail there. Then fix the cause with the smallest change. Leave the other tests behind. Never use `git stash`: every worktree shares one stash list. Commit the fixes separately from the original work, and do not push.

Then run those tests and the project's own checks (tests, lint, types). Do one round only: if something still fails, or a fix broke something else, tell the user. Do not start another round.

## 5. Hand over

- Delete the temporary folder.
- If every check passes, run `git update-ref refs/worktree/cck-ready HEAD`. It lets `gh pr create` through for this commit only; a new commit needs a new check. If a check fails, do not run it.
- Tell the user, in this order and briefly:
  1. **Fixed:** each bug in one line, with its commit.
  2. **Your call:** what was proven but not fixed, and why.
  3. **Not proven:** each in one line.
  4. **Not checked:** what the judges said they did not get to.
  5. The files to read, and what each is for.

Stop there. The user reads the code and decides when the pull request opens.
