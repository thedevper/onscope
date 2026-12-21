#!/usr/bin/env node
// PreToolUse on Read, worker sessions only (#1214): a Read with no range of a text file over WHOLE_READ_BYTES is
// refused once with the file's size and how to read the part needed. Measured: one such Read of a 185 KB Markdown
// file returns a page of about 42,000 tokens (Claude Code's cap is 50,000 a page), so two large docs read whole took a
// fresh worker past 100k before any code. A Read that names offset, limit, pages or allow_large passes, so the whole
// file stays one explicit call away. No safety guard: anything it cannot read or parse lets the call through.
import { statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { worker } from '../scripts/safety-confirm.mjs';

export const WHOLE_READ_BYTES = 50 * 1024;
// Read turns these into pictures, pages or cells itself; their bytes say nothing about tokens.
const NOT_TEXT = /\.(png|jpe?g|gif|webp|bmp|ico|pdf|ipynb)$/i;
const RANGED = ['offset', 'limit', 'pages', 'allow_large'];

// The refusal text for one hook input, or '' when the call passes.
export function wholeRead(input, isWorker = worker) {
  const t = input?.tool_input;
  const file = t?.file_path;
  if (input?.tool_name !== 'Read' || typeof file !== 'string' || NOT_TEXT.test(file)) return '';
  if (RANGED.some((k) => t[k] !== undefined && t[k] !== null && t[k] !== false)) return '';
  let size;
  try {
    const s = statSync(isAbsolute(file) ? file : join(input.cwd ?? '.', file));
    if (!s.isFile()) return '';
    size = s.size;
  } catch {
    return '';
  }
  if (size <= WHOLE_READ_BYTES || !isWorker(input.session_id)) return '';
  const kb = Math.round(size / 1024);
  return `onscope: ${file} is ${kb} KB, about ${Math.round(size / 4000)}k tokens of a worker's context if read whole (#1214). Find the part first with grep -n, then Read it with offset and limit. Only when the task needs every line, call Read again with allow_large: true.`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let text = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => (text += d));
  process.stdin.on('end', () => {
    let why = '';
    try {
      why = wholeRead(JSON.parse(text));
    } catch {
      // not JSON: let the call through
    }
    if (why) process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } })}\n`);
  });
}
