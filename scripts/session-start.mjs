// SessionStart hook: inject onscope's rules page, then the memory part (resume + expiring facts, ≤2,000 chars).
// A broken memory file never stops the rules: the memory part is skipped instead.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readStdin } from './lib/io.mjs';
import { pluginRoot } from './lib/paths.mjs';
import * as S from '../skills/map/scripts/store.mjs';

const RESUME_MAX = 2000; // budget B3

const input = await readStdin();
const rules = readFileSync(join(pluginRoot(), 'rules', 'rules.md'), 'utf8').trim();
let context = `onscope rules for this session. The user's own CLAUDE.md and messages win where they conflict.\n\n${rules}`;
try {
  const memory = resume(input);
  if (memory) context += `\n\n${memory}`;
} catch {}
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } }));

function resume({ cwd, session_id, source }) {
  const cut = (s, n) => ([...String(s)].length > n ? [...String(s)].slice(0, n - 1).join('') + '…' : String(s));
  const out = [];
  const here = S.domainForSession(session_id, cwd);
  const domains = new Set([...S.boundDomains(cwd), ...(here === '_unsorted' ? [] : [here])]);
  for (const d of domains) {
    const dir = join(S.domainDir(d), 'threads');
    const open = S.listFiles(dir).map((n) => S.readText(join(dir, n))).filter((t) => /^(in-progress|waiting)$/.test(S.frontmatter(t).status || ''));
    const t = open.sort((a, b) => String(S.frontmatter(b).updated).localeCompare(String(S.frontmatter(a).updated)))[0];
    if (t) {
      const f = S.frontmatter(t);
      const next = /^## Next\n([\s\S]*?)(?:\n## |$)/m.exec(t)?.[1].trim().replace(/^- /, '') || '-';
      out.push(`[${d}] thread "${/^# (.*)$/m.exec(t)?.[1] || f.id}" (${f.status}, updated ${f.updated})`);
      out.push(`  destination: ${cut(/^\*\*Destination:\*\* ?(.*)$/m.exec(t)?.[1] || '-', 200)}`, `  next: ${cut(next.split('\n')[0], 200)}`);
    }
    const last = S.journalFiles(d).map((n) => join(S.journalDir(d), n)).sort((a, b) => S.mtime(b) - S.mtime(a))[0];
    if (last) for (const l of S.readText(last).trimEnd().split('\n').slice(-3)) out.push(`  last: ${cut(l, 160)}`);
    const asks = inboxAsks(d, source !== 'compact');
    if (asks.length) out.push(`  open questions (ask once more; save with map answer):`, ...asks.map((i) => `  - ${i.id}: ${cut(i.text, 160)} (${i.kind} on ${i.node})`));
  }
  const exp = S.expiringFacts(7);
  if (exp.length) out.push('Facts expiring within 7 days (offer: renew / let expire):', ...exp.map((f) => `- [${f.domain}] ${f.node}: ${cut(f.text, 140)} (ends ${f.until})`));
  if (!out.length) return '';
  const head = 'onscope memory. If work is pending, say in one line where it stopped (user\'s language), ask the open questions, then wait: do not continue the work until the user says so.';
  return cut([head, ...out].join('\n'), RESUME_MAX);
}

// Items asked at proposal time (asked: 1) are asked once more here, then dropped (asked: 2).
// A compact restart is the same session, so it shows them without counting an ask.
function inboxAsks(d, count) {
  const items = S.readInbox(d);
  if (!items.length || !count) return items.filter((i) => Number(i.asked) < 2);
  try {
    return S.withLock(S.inboxFile(d), () => {
      const show = S.readInbox(d).filter((i) => Number(i.asked) < 2);
      S.writeInbox(d, show.map((i) => ({ ...i, asked: 2 })));
      return show;
    });
  } catch {
    return items.filter((i) => Number(i.asked) < 2); // locked by another session: show, count next time
  }
}
