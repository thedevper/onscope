#!/usr/bin/env node
// #1277: how many of this machine's recorded merge questions the judge's code checks would have let through to the models,
// had the owner declared every repo, its additive migrations too (#1288). It prints counts only: no repo, person, PR or question text. It reads approvals.jsonl,
// the workers' briefs (for the repo) and, by gh, each PR as it is now; it writes nothing and asks no model.
//   node scripts/merge-replay.mjs
// Not replayed, since no record holds them: whether the head held the default branch then, the health check, the pin, a file's mode, and
// what the two models would have said. "Would be judged" is so the most the judge could have allowed.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { additiveFiles, ghRead, ownerFiles, readChecks, repoName, requiredChecks } from './lib/judge-merges.mjs';
import { dataDir } from './lib/paths.mjs';

const ANY = { owner: [], files: [] };
// Where a repo keeps what undoes a migration, by its name or folder: there the owner would declare `down`.
const UNDO = /(^|[/._-])(down|undo|rollbacks?|revert)([/._-])/i;
const DEPLOYS = /deploys to live|deploys? to prod/i;
const ASKS_MERGE = /^\s*(?:\[อนุมัติ\]\s*)?(?:approve\s+|อนุมัติ\s*)?merge\b/i;

// The rows of a JSON-lines file; one that cannot be read throws, and lines that do not parse are counted.
function rowsOf(file) {
  const out = { rows: [], bad: 0 };
  for (const l of readFileSync(file, 'utf8').split('\n').filter((x) => x.trim())) {
    try {
      out.rows.push(JSON.parse(l));
    } catch {
      out.bad++;
    }
  }
  return out;
}
// The repo folder a worker worked in, by its registry entry or its brief's Where line; undefined when neither is left.
function folderOf(D, name, workers) {
  const w = workers.find((x) => x.name === name)?.repoPath;
  if (typeof w === 'string') return w;
  const brief = join(D, 'briefs', `${name}.md`);
  return existsSync(brief) ? /^\*\*Where:\*\* your own git worktree \S+ of (\/[^,]+),/m.exec(readFileSync(brief, 'utf8'))?.[1] : undefined;
}

// One question's outcome: 'judged', or why it stays with the owner. `read`: ghRead, swapped in tests.
export function outcomeOf(what, folder, { read = ghRead, name = repoName } = {}) {
  const n = /#(\d+)/.exec(what)?.[1];
  if (!n) return 'the question names no PR';
  if (!folder || !existsSync(folder)) return 'not read: the repo of its worker is not known here';
  try {
    const repo = name(folder);
    const pr = read(`repos/${repo}/pulls/${n}`);
    const files = read(`repos/${repo}/pulls/${n}/files?per_page=100`, { pages: true }).flat();
    if (files.length < pr.changed_files) return 'not read: GitHub lists only a part of the changed files';
    const sql = files.map((f) => f.filename).filter((f) => /\.sql$/i.test(f));
    // Whole paths as globs: a glob sign in one only matches wider, among this change's own files.
    const additive = { up: sql.filter((f) => !UNDO.test(f)), down: sql.filter((f) => UNDO.test(f)) };
    const { up, down, left } = additiveFiles(files.map((f) => ({ path: f.filename, added: f.status === 'added', blob: f.sha })), additive, (e) => {
      const { content, encoding } = read(`repos/${repo}/git/blobs/${e.blob}`);
      if (encoding !== 'base64') throw new Error('no blob');
      return Buffer.from(content, 'base64').toString('utf8');
    });
    const owner = ownerFiles(files.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean), ANY, [...up.map((u) => u.path), ...down]);
    // The reader's reason holds no name of the repo; the line number would only split the counts.
    if (owner.length) return owner.every((f) => left.has(f)) ? `owner: a migration that does not only add (${left.get(owner[0]).replace(/^line \d+, /, '')})` : 'owner: data, schema, infrastructure or deploy config';
    const judged = up.length ? 'judged, once additive migrations are declared' : 'judged';
    const expected = requiredChecks(repo, pr.base.ref, Infinity, read);
    const { problems, text } = readChecks(repo, pr.head.sha, expected, Infinity, read);
    if (problems.length) return 'owner: a check red, missing, skipped or cancelled';
    // With nothing required the owner would declare check names or a test command: some check ran green, or none did.
    if (!expected.length) return /: success(,|$)/.test(text) ? `${judged}${up.length ? ' and' : ', once'} its green checks${up.length ? '' : ' are declared'}` : 'owner: no CI check on the head (judged only on a recorded run of the declared tests)';
    return judged;
  } catch {
    return 'not read: GitHub or the repo folder could not be read';
  }
}

// { text, failed }: the counts for data folder D. `failed`: a file could not be read, so the counts are not the whole.
export function replay(D, how) {
  const { rows, bad } = rowsOf(join(D, 'approvals.jsonl'));
  const file = join(D, 'workers.json');
  const workers = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).workers ?? [] : [];
  const asked = rows.filter((r) => r.kind === 'question' && r.by === 'owner' && ASKS_MERGE.test(String(r.what ?? '')));
  const counts = new Map();
  for (const q of asked) {
    const o = outcomeOf(q.what, folderOf(D, q.worker, workers), how);
    counts.set(o, (counts.get(o) ?? 0) + 1);
  }
  const sum = (re) => [...counts].filter(([k]) => re.test(k)).reduce((n, [, v]) => n + v, 0);
  const out = [
    `Merge questions the owner answered: ${asked.length} (${asked.filter((q) => DEPLOYS.test(q.what)).length} say it deploys to live; ${asked.filter((q) => q.decision === 'allow').length} allowed)`,
    `Would be judged, at most: ${sum(/^judged/)}. Would stay with the owner: ${sum(/^owner|names no PR/)}. Could not be read: ${sum(/^not read/)}`,
    ...[...counts].sort((a, b) => b[1] - a[1]).map(([k, v]) => `  ${v}  ${k}`),
    ...(bad ? [`${bad} line(s) of approvals.jsonl do not parse, so a question may be missing here`] : []),
    'Not replayed: the default branch as it was then, the health check, the pin, and the two models.',
  ];
  return { text: `${out.join('\n')}\n`, failed: bad > 0 || sum(/^not read/) > 0 };
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const { text, failed } = replay(dataDir());
    process.stdout.write(text);
    if (failed) process.exitCode = 1;
  } catch (err) {
    // The code alone: a message may hold a path.
    process.stderr.write(`merge-replay: approvals.jsonl or workers.json could not be read (${err.code ?? err.name})\n`);
    process.exitCode = 1;
  }
}
