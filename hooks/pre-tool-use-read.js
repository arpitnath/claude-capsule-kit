#!/usr/bin/env node
/**
 * PreToolUse hook for Read: sends whole-file reads over 50KB to progressive-reader.
 */

import { existsSync, readFileSync, statSync } from 'fs';
import { homedir } from 'os';
import { extname, join } from 'path';
import { isDisabled } from './lib/crew-detect.js';

const MAX_BYTES = 50 * 1024;
const NATIVE_TYPES = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.ico', '.pdf', '.ipynb']);
const READER = join(homedir(), '.claude', 'bin', 'progressive-reader');

const { tool_use_id: id = '', tool_input = {} } = JSON.parse(readFileSync(0, 'utf8'));
const { file_path: path = '', offset, limit } = tool_input;
const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
const ranged = offset !== undefined || limit !== undefined;
// In Code Mode the read goes to Claude's code, not into its context. These prefixes mark such calls:
// https://code.claude.com/docs/en/code-mode#monitor-code-mode-with-opentelemetry
const fromCode = /^(repl_|toolu_cc_)/.test(id);

// The reader is optional (it needs Go), so without it a denial would leave Claude no way to read the file.
if (size > MAX_BYTES && !ranged && !fromCode && !NATIVE_TYPES.has(extname(path).toLowerCase()) && existsSync(READER) && !isDisabled()) {
  const quoted = `'${path.replaceAll("'", "'\\''")}'`;
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason:
        `File is ${Math.round(size / 1024)}KB (limit 50KB). List its sections with: ${READER} --path ${quoted} --list ` +
        '— then read one with --chunk N, or use Read with offset and limit.',
    },
  }));
}
