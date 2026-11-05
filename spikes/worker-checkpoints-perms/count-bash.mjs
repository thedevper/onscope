// Spike I3: how many tool calls in past worker transcripts would ask in acceptEdits mode.
// node count-bash.mjs <projects dir glob prefix>   e.g. ~/.claude/projects/-Users-me-work-onscope--claude-worktrees-
// A Bash call is counted as "would ask" unless its first word is a read-only or filesystem command that
// acceptEdits passes (an approximation of Claude Code's list; see the note). Edits never ask in acceptEdits.
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const prefix = process.argv[2];
const dir = dirname(prefix);
const PASS = new Set('ls cat head tail wc grep rg find echo pwd which sed awk sort uniq cut tr diff file stat du date true test mkdir touch rm rmdir mv cp chmod cd'.split(' '));
const rows = [];
for (const d of readdirSync(dir).filter((n) => n.startsWith(basename(prefix)))) {
  let calls = 0, ask = 0, edits = 0;
  const firsts = {};
  for (const f of readdirSync(join(dir, d)).filter((n) => n.endsWith('.jsonl'))) {
    for (const line of readFileSync(join(dir, d, f), 'utf8').split('\n')) {
      if (!line.includes('"tool_use"')) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      for (const c of m.message?.content ?? []) {
        if (c.type !== 'tool_use') continue;
        if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(c.name)) edits++;
        if (c.name !== 'Bash') continue;
        calls++;
        const first = String(c.input?.command ?? '').trim().split(/\s+/)[0].replace(/^.*\//, '');
        if (!PASS.has(first)) { ask++; firsts[first] = (firsts[first] ?? 0) + 1; }
      }
    }
  }
  if (calls) rows.push({ worker: d.slice(basename(prefix).length), bash: calls, wouldAsk: ask, edits, top: Object.entries(firsts).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k}:${v}`).join(' ') });
}
rows.sort((a, b) => b.bash - a.bash);
for (const r of rows) console.log(`${r.worker.padEnd(26)} bash=${String(r.bash).padStart(4)} wouldAsk=${String(r.wouldAsk).padStart(4)} edits=${String(r.edits).padStart(3)}  ${r.top}`);
const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
const med = (k) => { const v = rows.map((r) => r[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
console.log(`\n${rows.length} workers; bash total ${sum('bash')}, would ask ${sum('wouldAsk')} (${Math.round((100 * sum('wouldAsk')) / sum('bash'))}%); median per worker: bash ${med('bash')}, would ask ${med('wouldAsk')}`);
