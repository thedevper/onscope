// The domain map CLI: domains, threads, inbox proposals, facts, parked ideas. See ../SKILL.md.
import { execFileSync } from 'node:child_process';
import { accessSync, appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, renameSync, statSync, writeSync } from 'node:fs';
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { readJson, readStdinText } from '../../../scripts/lib/io.mjs';
import { liveSessions, quiet, startedJobs, threadHolder, threadId } from '../../../scripts/lib/sessions.mjs';
import { dataDir, home, real, under } from '../../../scripts/lib/paths.mjs';
import { choicesOf, mergeLabel } from '../../../scripts/lib/merge-ask.mjs';
import * as S from './store.mjs';
import { isGate, isReview, MARKS, oneMark, typedChoice } from '../../../mods/lib/marks.mjs';

// Marks (mods/lib/marks.mjs, brief.md): [อนุมัติ] a gate; [รีวิว] a review item the worker already acted on (its
// ตัดสินเอง recorded), which waits for no answer and never keeps a thread from done (owner 2026-11-16).

// Flags that may be given several times keep every value, in order (a thread write with three --decision
// flags kept only the last, 2026-11-07); any other flag given twice is refused below, not silently dropped.
const MANY = ['folder', 'alias', 'waiting', 'decision', 'blocker', 'park', 'note', 'done'];
// The flags that change a thread's content: only its owner writes them (a --note is anyone's).
const EDITS = ['title', 'destination', 'check', 'next', 'blocker', 'decision', 'park', 'status', 'waiting', 'nodes', 'done'];
const ONE = ['kind', 'session', 'title', 'destination', 'next', 'check', 'status', 'nodes', 'from', 'domain', 'thread', 'cwd', 'items', 'waiting-was'];
const parsed = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      tokens: true,
      options: Object.fromEntries([
        ...ONE.map((k) => [k, { type: 'string' }]),
        ...MANY.map((k) => [k, { type: 'string', multiple: true }]),
        ...['yes', 'no', 'take'].map((k) => [k, { type: 'boolean' }]),
        ['help', { type: 'boolean', short: 'h' }],
      ]),
    });
  } catch (err) {
    // An unknown flag or one with no value: one line, like every other refusal, not a stack trace (said below, once
    // the command's forms are defined). An unknown one is named with the command's own options: node's text points
    // to a `--` positional, the wrong fix.
    // The command is the first word that is not a flag's value; --help still prints help.
    const argv = process.argv.slice(2);
    const valued = (a) => a?.startsWith('--') && [...ONE, ...MANY].includes(a.slice(2));
    const flag = err.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && /'(-+[^']*)'/.exec(err.message)?.[1];
    return {
      values: { help: argv.some((a) => a === '--help' || a === '-h') },
      positionals: [argv.find((a, i) => !a.startsWith('-') && !valued(argv[i - 1]))],
      tokens: [],
      bad: flag ? { flag } : { msg: err.message },
    };
  }
})();
const { values: o, positionals: [cmd, ...pos] } = parsed;
// A repeated switch (--yes --yes) loses nothing, so only value flags are counted.
const twice = parsed.tokens.filter((t) => t.kind === 'option' && ONE.includes(t.name)).map((t) => t.name).find((n, i, all) => all.indexOf(n) !== i);

const fail = (msg) => {
  throw new Error(msg);
};
const now = () => {
  const { date, time } = S.stamp();
  return `${date}T${time}`;
};
// A done item's check ticks it unless it starts 'unchecked' or counts failures or errors above zero (master review
// of #115: '<item> | npm test: 3 fail' ticked): '3 fail', '3 tests failed', 'fail 2', 'failing: 2', '2 errors'; a
// pass count before it ('pass 12 fail 0') is no failure. A plain 'fail' is no count: 'failed before, pass after'
// and 'diff read' are honest checks (143 of 248 real done lines on 2026-11-09 name no pass word), but a counted
// 'before' ('3 fail before the fix') also leaves it open. No check, no tick.
const passed = (check) => !!check && !/^unchecked\b/i.test(check) && !/(?<!\bpass(?:es|ed|ing)?:?\s+)\b[1-9]\d*\s+(?:(?:tests?|specs?|cases?)\s+)?(?:fail(?:s|ed|ing|ures?)?|errors?)\b|\b(?:fail(?:s|ed|ing|ures?)?|errors?)\s*[:=]?\s*[1-9]/i.test(check);
// A stored value: cleaned to one line; refused when cleaning leaves nothing. Over its cap a field is cut with a
// warning naming it; a note is refused instead, since a cut note lost a worker's Understanding unseen (#681).
const val = (raw, what) => {
  const chars = [...(S.oneLine(raw) || fail(`${what} is empty or holds credential/<private> text; not saved`))];
  const max = what === 'note' ? 4000 : 500;
  if (chars.length <= max) return chars.join('');
  if (what === 'note') fail(`note is ${chars.length} characters, over the ${max} cap; nothing was written. Shorten it, or put the long text in a file and name the file in the note.`);
  process.stderr.write(`map: ${what} is ${chars.length} characters, over its ${max} cap: cut to ${max} if this call saves\n`);
  return chars.slice(0, max).join('');
};
const domain = (d = pos[0]) => {
  S.checkName(d, 'domain');
  if (!existsSync(join(S.domainDir(d), 'domain.md'))) {
    // A thread's name where the domain goes (#360): init would make a domain of it, the wrong fix.
    const of = S.listDomains().filter((x) => existsSync(join(S.domainDir(x), 'threads', `${d}.md`)));
    if (of.length) fail(`no domain "${d}", but ${d} is a thread in ${of.join(', ')}: ${cmd === 'thread' ? `the order is thread <domain> <name>, as in map.mjs thread ${of[0]} ${d}` : cmd === 'park' ? `--domain takes the domain and --thread the thread, as in --domain ${of[0]} --thread ${d}` : `the order is domain first (usage: map.mjs ${FORMS[cmd][1]})`}`);
    fail(`no domain "${d}"; create it with: map.mjs init ${d}`);
  }
  return d;
};

// A node id that may be stored: the type:name shape, one token, unchanged by the credential filter.
const nodeId = (d, id) => {
  S.nodeFile(d, id);
  if (/[\s,[\]{}]/.test(id) || S.oneLine(id) !== id) fail('bad node id (spaces, brackets, credential or <private> text)');
  return id;
};

// Markdown sections (## Name): replace the body or append a line.
function section(text, name, lines, append) {
  const re = new RegExp(`(^## ${name}\\n)([\\s\\S]*?)(?=\\n## |$(?![\\s\\S]))`, 'm');
  if (!re.test(text)) text = `${text.trimEnd()}\n\n## ${name}\n`;
  return text.replace(re, (_, head, body) => {
    // Appending keeps the body as written, blank lines included (paragraph breaks); only trailing blanks go.
    const kept = append && body.trim() ? body.replace(/\s+$/, '').split('\n') : [];
    // `lines` may be a function of the old body's lines, for a section rewritten from what it holds.
    return head + (typeof lines === 'function' ? lines(body.split('\n')) : [...kept, ...lines]).join('\n') + '\n';
  });
}

const cmds = {
  domains() {
    for (const d of S.listDomains()) {
      const f = S.frontmatter(S.readText(join(S.domainDir(d), 'domain.md')));
      console.log(`${d} (${f.kind || '?'})${S.domainFolders(d).length ? ': ' + S.domainFolders(d).join(', ') : ''}`);
    }
  },

  init() {
    const d = S.checkName(pos[0], 'domain');
    const file = join(S.domainDir(d), 'domain.md');
    // Folders are stored canonical. HOME, a folder above it or / would bind every project below it.
    const folders = (o.folder || []).map((f) => {
      const p = S.expand(f);
      if (!existsSync(p) || !statSync(p).isDirectory()) fail(`no such folder: ${f}`);
      if (S.atOrAboveHome(p)) fail(`refusing to bind folder ${p}: it is HOME, above it, or /; bind the project folder instead`);
      return p;
    });
    const kind = o.kind ?? 'tech';
    if (!['tech', 'non-tech'].includes(kind)) fail('bad --kind (tech | non-tech)');
    S.withLock(file, () => {
      let text = S.readText(file);
      if (!text) text = `---\nname: ${d}\nkind: ${kind}\naliases: [${(o.alias || []).map((a) => val(a, 'alias')).join(', ')}]\nfolders:\n---\n# ${d}\n`;
      // Rewrite the folder list: kept entries that are still allowed, then the new ones, once each.
      const kept = listedFolders(text).filter((f) => !S.atOrAboveHome(S.expand(f)));
      const all = [...new Map([...kept, ...folders].map((f) => [S.expand(f), f])).values()];
      S.writeText(file, setFolders(text, all));
    });
    console.log(`domain ${d}: ${file}`);
  },

  // The undo of a folder bind: each --folder leaves the domain's list, matched by its real path (so a folder
  // since deleted can still be unbound). A folder not bound there is refused and nothing is written.
  unbind() {
    const d = domain();
    if (!o.folder?.length) fail('unbind needs --folder <path>');
    const gone = new Set(o.folder.map(S.expand));
    const file = join(S.domainDir(d), 'domain.md');
    S.withLock(file, () => {
      const text = S.readText(file);
      const kept = listedFolders(text).map((f) => [f, S.expand(f)]);
      const missing = [...gone].filter((g) => !kept.some(([, r]) => r === g));
      if (missing.length) fail(`not bound to ${d}: ${missing.join(', ')} (bound: ${kept.map(([f]) => f).join(', ') || 'none'}). Nothing was written.`);
      S.writeText(file, setFolders(text, kept.filter(([, r]) => !gone.has(r)).map(([f]) => f)));
    });
    console.log(`unbound from ${d}: ${[...gone].join(', ')}`);
  },

  // Move this session's _unsorted journal into the domain, so later lines land there too.
  bind() {
    const d = domain();
    const slug = S.sessionSlug(o.session || fail('--session is required'));
    const moved = S.journalFiles('_unsorted').filter((n) => S.isJournalOf(n, slug));
    mkdirSync(S.journalDir(d), { recursive: true });
    for (const n of moved) S.mergeJournal(join(S.journalDir('_unsorted'), n), join(S.journalDir(d), n));
    console.log(`session bound to ${d}; ${moved.length} journal file(s) moved`);
  },

  overview() {
    const d = domain();
    const dir = join(S.domainDir(d), 'nodes');
    const nodes = S.listFiles(dir).map((n) => {
      const text = S.readText(join(dir, n));
      const f = S.frontmatter(text);
      const facts = text.split('\n').filter((l) => S.FACT.test(l) && !l.includes('] ~~') && S.markLine(l) === l).length;
      return { id: f.stale === undefined ? f.id : `${f.id} [stale]`, links: (f.links || []).filter((l) => !S.SCAN_LINK.test(`  - ${l}`)).length, facts, summary: /^# .*\n+([^#\n-].*)/m.exec(text)?.[1] || '' };
    });
    const out = [`# ${d}`, '## Nodes (most facts first)'];
    for (const n of nodes.sort((a, b) => b.facts - a.facts || b.links - a.links)) out.push(`- ${n.id}: ${n.links} links, ${n.facts} facts. ${n.summary}`);
    out.push('## Open threads');
    for (const t of threads(d).filter((t) => t.status !== 'done')) out.push(`- ${t.name} (${t.status}, ${t.updated}): ${t.destination}`);
    out.push('## Expiring within 7 days');
    for (const f of S.expiringFacts(7, undefined, undefined, [d])) out.push(`- ${f.node}: ${f.text} (ends ${f.until})`);
    out.push(`## Inbox: ${S.readInbox(d).length} waiting`);
    console.log(out.join('\n').slice(0, 4000));
  },

  show() {
    const t = /^thread:(.+)$/.exec(pos[1] || '');
    const file = t ? join(S.domainDir(domain()), 'threads', `${S.checkName(t[1], 'thread')}.md`) : S.nodeFile(domain(), pos[1]);
    const text = S.readText(file) || fail(t ? `no thread ${pos[1]}: looked for ${file}` : `no node ${pos[1]}`);
    process.stdout.write(text.split('\n').map((l) => S.markLine(l)).join('\n'));
  },

  search() {
    const d = domain();
    const words = pos.slice(1).join(' ').toLowerCase() || fail('search needs words');
    for (const sub of ['nodes', 'threads']) {
      const dir = join(S.domainDir(d), sub);
      for (const n of S.listFiles(dir)) {
        const text = S.readText(join(dir, n));
        const id = S.frontmatter(text).id || n;
        const gone = typeof S.frontmatter(text).stale === 'string' ? ' [stale]' : '';
        for (const l of text.split('\n')) if (l.toLowerCase().includes(words)) console.log(`${id}${gone}: ${S.markLine(l).trim()}`);
      }
    }
  },

  // #1268: moves what the retired code scan left to the Trash, in every domain: the nodes that hold only what it wrote,
  // its scan/ folder, and a folder an earlier prune could not hand over. Without --yes it only counts and names them. A
  // node with a fact (struck or past too), a link or any other line a person saved stays.
  async prune() {
    const scanned = (text) => {
      const [, fm, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text) ?? [];
      const name = /^id: (?:module|table|service|repo):(.+)$/m.exec(fm)?.[1];
      return !!name && /^source: scan@/m.test(fm) && body.trimEnd() === `# ${name}\n\n## Facts`
        && fm.split('\n').every((l) => S.SCAN_LINK.test(l) || /^(?:(?:id|domain|stale): .*|type: (?:module|table|service|repo)|source: scan@[0-9a-f]+|aliases: \[\]|links:(?: \[\])?)$/.test(l));
    };
    const found = S.listDomains().map((d) => {
      const dir = join(S.domainDir(d), 'nodes');
      const all = S.listFiles(dir);
      return { d, dir, all, bare: all.filter((n) => scanned(S.readText(join(dir, n)))) };
    }).filter((x) => x.bare.length);
    const state = join(dataDir(), 'scan');
    const waiting = quiet(() => readdirSync(dataDir()), []).filter((n) => /^onscope-scan-nodes-\d+$/.test(n)).map((n) => join(dataDir(), n));
    for (const { d, all, bare } of found) console.log(`${d}: ${bare.length} of ${all.length} nodes: ${bare.map((n) => n.slice(0, -3)).join(', ')}`);
    console.log(`${found.reduce((n, x) => n + x.bare.length, 0)} node(s) hold only what the retired code scan wrote${existsSync(state) ? `, and its folder ${state} is left` : ''}`);
    for (const p of waiting) console.log(`An earlier prune took nodes out of the map that did not reach the Trash: ${p}`);
    if (!found.length && !existsSync(state) && !waiting.length) return;
    if (!o.yes) return console.log('Nothing was moved. Run it again with --yes to move them to the Trash.');
    const { toTrash } = await import('../../../scripts/lib/judge-backup.mjs');
    // One folder goes to the Trash, laid out as the data folder is, so putting it back is one copy.
    const out = join(dataDir(), `onscope-scan-nodes-${Date.now()}`);
    const failed = [];
    let moved = 0;
    // One that is locked or cannot be moved is skipped and named, so the ones already moved still reach the Trash.
    const move = (from, to) => {
      mkdirSync(dirname(to), { recursive: true });
      renameSync(from, to);
    };
    const attempt = (what, fn) => {
      try {
        fn();
      } catch (err) {
        failed.push(`${what}: ${err.message}`);
      }
    };
    for (const { d, dir, bare } of found) for (const n of bare) attempt(`${d} ${n.slice(0, -3)}`, () => S.withLock(join(dir, n), () => {
      if (!scanned(S.readText(join(dir, n)))) return; // written since it was counted
      move(join(dir, n), join(out, 'domains', d, 'nodes', n));
      moved++;
    }));
    if (existsSync(state)) attempt(state, () => move(state, join(out, 'scan')));
    const stuck = [out, ...waiting].filter((p) => existsSync(p) && !toTrash(p));
    if (!stuck.includes(out)) console.log(`${moved} node(s) moved to the Trash${moved ? `, in the folder ${basename(out)}` : ''}`);
    const wrong = [
      ...(failed.length ? [`${failed.length} skipped, still in place: ${failed.join('; ')}`] : []),
      ...stuck.map((p) => `the Trash could not be reached: ${p === out ? `${moved} node(s) were taken out of the map and wait` : 'an earlier prune\'s nodes still wait'} in ${p}`),
    ];
    if (wrong.length) fail(`${wrong.join('\n')}\nRun prune --yes again to retry.`);
  },

  thread() {
    const d = domain();
    const name = S.checkName(pos[1], 'thread');
    const file = join(S.domainDir(d), 'threads', `${name}.md`);
    const me = o.session ? S.sessionSlug(o.session) : '';
    const nodes = o.nodes?.split(',').map((n) => n.trim()).filter(Boolean).map((n) => nodeId(d, n));
    let reopened = false;
    S.withLock(file, () => {
      let t = S.readText(file) || `---\nid: thread:${name}\ndomain: ${d}\nstatus: in-progress\nsession: \nowner: ${me}\nnodes: []\nupdated: \nwaiting_on_owner: null\n---\n# ${o.title ? val(o.title, 'title') : name}\n**Destination:** \n**Check:** ⏳\n\n## Next\n\n## Decisions\n\n## Parked\n\n## Blockers\n- none\n\n## Notes\n`;
      const { date, time } = S.stamp();
      // One owner session at a time (formats: owner:). Others append notes only, unless they --take it from an
      // owner that no longer holds it (holderOf below).
      const owner = typeof S.frontmatter(t).owner === 'string' ? S.frontmatter(t).owner : ''; // an empty `owner:` parses as a list
      const edits = EDITS.filter((k) => o[k] !== undefined);
      const way = `add a --note, or start on your own thread (map.mjs thread ${d} <new-name>)`;
      if (owner && owner !== me && !o.take) {
        // With no --session the caller may be the owner that left the flag out (#367): say that first.
        // #736: an owner that holds nothing any more (ended) leaves the thread to --take; the refusal names it, so the
        // master can close a thread its gone worker left open. A live owner's refusal still does not offer it.
        if (edits.length || o.note === undefined) {
          const ended = me && holderOf(owner, `thread:${name}`, me) === '' ? '; nothing holds it any more (its session ended or its workers moved on), so run it again with --take to take the thread over and write it' : '';
          fail(`thread ${name} is owned by session ${owner}${me ? `; ${way}${ended}` : `, and this call has no --session: if that is your session, run it again with --session <your session id>; else ${way}`}`);
        }
      } else if (o.take || !owner) {
        if (o.take && !me) fail('--take needs --session');
        if (owner && owner !== me) {
          const h = holderOf(owner, `thread:${name}`, me);
          if (h) fail(`thread ${name} is held by ${h}, so --take leaves it; ${way}. Nothing was written.`);
          t = section(t, 'Decisions', [`- ${date} ${time}: ${me} took the thread over from ${owner}`], true);
        }
        if (me) t = S.setFrontmatter(t, 'owner', me);
      }
      if (o.note !== undefined) t = section(t, 'Notes', o.note.map((n) => `- ${date} ${time} ${me || 'nosession'}: ${val(n, 'note')}`), true);
      if (o.destination !== undefined) {
        const dest = val(o.destination, 'destination');
        const old = /^\*\*Destination:\*\* ?(.*)$/m.exec(t)?.[1].trim();
        if (old && old !== dest) t = section(t, 'Decisions', [`- ${date} ${time}: destination changed. Was: ${old}`], true);
        t = t.replace(/^\*\*Destination:\*\*.*$/m, `**Destination:** ${dest}`);
      }
      if (o.check !== undefined) t = t.replace(/^\*\*Check:\*\*.*$/m, `**Check:** ${val(o.check, 'check')}`);
      if (o.next !== undefined) t = section(t, 'Next', [`- ${val(o.next, 'next')}`]);
      if (o.blocker !== undefined) t = section(t, 'Blockers', o.blocker.map((b) => `- ${val(b, 'blocker')}`));
      if (o.decision !== undefined) t = section(t, 'Decisions', o.decision.map((x) => `- ${date}: ${val(x, 'decision')}`), true);
      // The done list (docs/formats.md, brief.md): an item written again with a check replaces its line, so a tick
      // lands in place; listed again bare (a re-list after a wake), it keeps its line. Report-only (owner 2026-11-07): nothing here refuses a write or blocks done.
      if (o.done !== undefined) {
        t = section(t, 'Done list', (old) => {
          const isItem = (l) => /^- \[[ x]\] /.test(l);
          const items = new Map(o.done.some((x) => !x.trim()) ? [] : old.filter(isItem).map((l) => [l.slice(6).split(' | ')[0], l]));
          for (const x of o.done.filter((x) => x.trim())) {
            const [item, check = ''] = val(x, 'done item').split(/\s+\|(?:\s+(.*)|$)/s);
            if (!check && items.has(item)) continue; // a bare item listed again keeps its tick and check
            items.set(item, `- [${passed(check) ? 'x' : ' '}] ${item}${check ? ` | ${check}` : ''}`);
          }
          return [...old.filter((l) => l.trim() && !isItem(l)), ...items.values()]; // a hand-written line is kept
        });
      }
      if (o.park !== undefined) t = section(t, 'Parked', o.park.map((x) => `- ${val(x, 'parked idea')}`), true);
      if (o.status) t = S.setFrontmatter(t, 'status', /^(in-progress|waiting|done|parked)$/.test(o.status) ? o.status : fail(`bad --status ${JSON.stringify(S.oneLine(o.status, 40))}: use in-progress, waiting, done or parked. Nothing was written.`));
      // A question with its choices (rules/rules.md rule 6, Thinking partner: the question at most 200 characters, each choice at most 60):
      // the owner answers from the pane alone, so it is kept whole up to 1200 characters (300 cut a live
      // question's choices off, 2026-11-02).
      // Every open question at once (owner 2026-11-02: all choices in the pane), one --waiting each,
      // kept on the one frontmatter line joined by ` ;; `. --waiting "" clears them.
      // Each question ends in its choices, `[choice 1 | choice 2]` (or `[]` for an open one): the pane draws a
      // button per choice (owner 2026-11-03: four questions came with no choices, so the owner had to type).
      // A "question" with no words before its brackets (`[]`, 2026-11-03: a worker cleared with it) asks
      // nothing: it is dropped, so `--waiting "[]"` clears like `--waiting ""`.
      if (o['waiting-was'] !== undefined && o.waiting === undefined) fail('--waiting-was goes with --waiting: it guards that write and does nothing alone. Nothing was written.');
      const qs = (o.waiting ?? []).map((q) => oneMark(S.oneLine(q, 1200).replaceAll(';;', ';'))).filter((q) => q.replace(/\[[^\]]*\]\s*$/, '').replace(MARKS, '').trim());
      const bare = qs.find((q) => !/\[[^\]]*\]\s*$/.test(q));
      if (bare) fail(`--waiting "${bare.slice(0, 80)}…" has no choices: end each question with its choices in brackets, [choice 1 | choice 2]; a question is at most 200 characters and each choice at most 60 (or [] for an open question with none). Nothing was written.`);
      // #1177: a press sends only the label, so a choice that tells the owner to type text never gets its text.
      const typed = qs.map(typedChoice).find(Boolean);
      if (typed) fail(`--waiting choice "${typed.slice(0, 60)}" asks the owner to type text: a press sends only the label, so make each choice a complete answer, or ask the master to collect the text in chat. Nothing was written.`);
      // #1201: a merge question whose yes --go would refuse asks the owner twice; --ask refuses it by the same reading.
      for (const q of qs.filter(isGate)) {
        const [yes] = choicesOf(q);
        const fix = yes === undefined ? undefined : mergeLabel(q, yes);
        if (fix) fail(`--waiting: --go would not read "${yes}" as the owner's yes to this merge: ${fix.ask ? `ask it as "${fix.ask}" and ` : ''}give the yes first, such as "${fix.label}". Not asking to merge a PR? Reword it so it does not read as one. Nothing was written.`);
      }
      // One question set at a time (owner 2026-11-05): the pane sends a set's answers together, once every
      // question of it is answered. A write keeps the open set's id while it still holds one of its questions
      // (one added, one reworded while another stays, the answered ones taken out after a partial send); a new set starts when
      // none was open or none of its questions is left (the owner answered them all). No question: no set.
      // An approval ([อนุมัติ], master review 2026-11-05) is in no set: it neither holds one open nor waits for one,
      // so a standing "merge when CI is green?" never holds the next design questions back.
      // Read raw: frontmatter() takes a line in brackets for a list, and `[อนุมัติ] q [a | b]` is one.
      const raw = (k) => new RegExp(`^${k}:[ \\t]*(.*)$`, 'm').exec(/^---\n([\s\S]*?)\n---/.exec(t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'))?.[1] ?? '')?.[1].trim() ?? '';
      let dropRows = '';
      if (o.waiting !== undefined) {
        // #1454: a script that takes one question out read the others first; one written since would be lost with its write.
        if (o['waiting-was'] !== undefined && raw('waiting_on_owner') !== o['waiting-was'].trim()) fail(`thread ${name}: waiting_on_owner changed meanwhile: read it again. Nothing was written.`);
        const was = raw('waiting_on_owner').split(' ;; ');
        const open = raw('waiting_set').replace(/^null$/, '');
        const at = new Date().toISOString();
        const asks = qs.filter((q) => !isGate(q) && !isReview(q));
        // Approvals and review items ([รีวิว]) are in no set: each is answered alone, so none holds another back.
        // Alone they still get an id (a new one each write), so the pane knows the thread writes sets
        // and answers each alone; with no id it would group them as an older thread's questions.
        const set = !qs.length ? 'null' : asks.length && open && asks.some((q) => was.includes(q)) ? open : at;
        // waiting_stamps: one stamp per question, in its order. A question kept word for word keeps its stamp; a new or
        // reworded one (or one asked again after it was taken out) gets this write's, so the pane can keep question
        // order across edits and reloads. A thread written before it gives its old questions their waiting_at.
        // waiting_stamps_at is the waiting_at the stamps were written with: a map.mjs from before waiting_stamps
        // rewrites the questions and waiting_at but leaves the stamps, which then belong to other questions, so a
        // line whose waiting_stamps_at is not waiting_at counts as missing. A line with no waiting_stamps_at (a
        // map.mjs between the two) is trusted while its count matches, as before.
        const iso = (s) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s) ? s : '');
        const stamps = raw('waiting_stamps').split(' ;; ');
        const [wasAt, tag] = [raw('waiting_at'), raw('waiting_stamps_at')];
        const old = iso(wasAt) || at;
        const mine = stamps.length === was.length && (!tag || tag === wasAt);
        const kept = new Map(was.map((q, i) => [q, (mine && iso(stamps[i])) || old]));
        const each = qs.map((q) => kept.get(q) ?? at).join(' ;; ') || 'null';
        const fields = { waiting_on_owner: qs.join(' ;; ') || 'null', waiting_at: at, waiting_set: set, waiting_stamps: each, waiting_stamps_at: at };
        for (const [k, v] of Object.entries(fields)) t = S.setFrontmatter(t, k, v);
        // #685: an [อนุมัติ] question this write takes out (compared as --waiting writes it, so one only re-marked or
        // re-spaced stays) is kept in the domain's dropped-asks.jsonl (under domains/, which a sandboxed worker may
        // write) with its own stamp (null when the thread had none), so worker.mjs --pending still names one that left
        // with no recorded decision; no press of it is ever recorded (#707). Appended once the thread
        // write is done; a log that cannot be written stops nothing: the thread is the worker's to keep.
        const asWritten = (q) => oneMark(S.oneLine(q, 1200).replaceAll(';;', ';'));
        const stampOf = (q) => (mine && iso(stamps[was.indexOf(q)])) || iso(wasAt) || null;
        dropRows = was.filter((q) => isGate(q) && !qs.includes(asWritten(q))).map((q) => `${JSON.stringify({ at, thread: `thread:${name}`, what: q, asked: stampOf(q), session: me })}\n`).join('');
      }
      // A done thread asks nothing (owner 2026-11-05): the pane drops a done thread's questions, and a merge
      // approval left in a done thread never reached the owner. So a write that leaves a question open never
      // stores done: an asked --status done is refused (nothing written); a question written into a thread already
      // done turns it waiting, said below. --status done with --waiting "" in the same call is fine.
      // Only the owner's write (or a take-over) changes status: another session's --note leaves it.
      // A review item ([รีวิว]) waits for nothing: one left open keeps the thread done; the pane shows it as รีวิวทีหลัง.
      const holds = raw('waiting_on_owner').split(' ;; ').some((q) => !/^(null|\[\])?$/.test(q) && !isReview(q));
      if ((!owner || owner === me || o.take) && holds && S.frontmatter(t).status === 'done') {
        if (o.status === 'done') fail(`thread ${name}: a question is still open, so it cannot be done (set --status waiting while you wait); clear it with --waiting "" first (or in the same call), then set --status done. Nothing was written.`);
        t = S.setFrontmatter(t, 'status', 'waiting');
        reopened = true;
      }
      if (nodes) t = S.setFrontmatter(t, 'nodes', `[${nodes.join(', ')}]`);
      if (me && (!owner || owner === me || o.take)) t = S.setFrontmatter(t, 'session', me);
      S.writeText(file, S.setFrontmatter(t, 'updated', now()));
      if (dropRows) quiet(() => appendFileSync(join(S.domainDir(d), 'dropped-asks.jsonl'), dropRows, { mode: 0o600 }));
    });
    console.log(`thread ${name} saved: ${file}`);
    if (reopened) console.log(`status set to waiting, not done: a question is open in waiting_on_owner. Set --status done once the last answer is in and --waiting "" clears it.`);
  },

  async propose() {
    const d = domain();
    let items;
    try {
      items = JSON.parse(o.items ?? (await readStdinText()));
    } catch {
      fail('propose reads a JSON array of {kind, node, text, source?, until?, to?, type?, by?} from stdin or --items');
    }
    if (!Array.isArray(items) || items.length > 5) fail('propose takes at most 5 items at a time');
    S.withLock(S.inboxFile(d), () => {
      const inbox = S.readInbox(d);
      const { date } = S.stamp();
      const nextId = S.inboxIds(d, inbox, date);
      let dropped = 0;
      const added = [];
      for (const it of items) {
        const text = S.oneLine(it.text, 300);
        if (!text || !['fact', 'link', 'invalidate'].includes(it.kind)) {
          dropped++;
          continue;
        }
        nodeId(d, it.node);
        if (it.kind === 'link') nodeId(d, it.to);
        const item = { id: nextId(), asked: 1, kind: it.kind, node: it.node, text, source: S.oneLine(it.source || `session ${date}`, 200) || `session ${date}` };
        for (const k of ['until', 'to', 'type', 'by']) if (it[k]) item[k] = S.oneLine(it[k], 200);
        if (o.session) item.session = S.sessionSlug(o.session);
        item.asked_by = `[${S.sessionSlug(o.session)}]`;
        item.asked_at = now();
        added.push(item);
      }
      S.writeInbox(d, [...inbox.filter((i) => !S.askExpired(i)), ...added]);
      console.log(`${added.length} item(s) in the inbox${dropped ? `; ${dropped} dropped (credential, <private> or bad kind)` : ''}`);
      for (const i of added) console.log(`${i.id}: ${i.kind} ${i.node}: ${i.text}`);
    });
  },

  // The model asked these items (from the resume): record this session. An item asked in 2 distinct
  // sessions is no longer shown to a new session, and leaves the inbox 24 h after its last ask.
  asked() {
    const d = domain();
    const sid = S.sessionSlug(o.session || fail('--session is required'));
    const ids = new Set(pos.slice(1));
    S.withLock(S.inboxFile(d), () => {
      const inbox = S.readInbox(d);
      const missing = [...ids].filter((id) => !inbox.some((i) => i.id === id));
      if (missing.length) fail(`not in the inbox: ${missing.join(', ')}`);
      const kept = inbox.map((i) => {
        if (!ids.has(i.id)) return i;
        const by = [...new Set([...S.askedBy(i), sid])];
        return { ...i, asked: by.length, asked_by: `[${by.join(', ')}]`, asked_at: now() };
      });
      S.writeInbox(d, kept.filter((i) => !S.askExpired(i)));
    });
    console.log(`${ids.size} item(s) marked asked in session ${sid}`);
  },

  inbox() {
    for (const i of S.readInbox(domain())) console.log(`${i.id} (asked ${i.asked}): ${i.kind} ${i.node}: ${i.text}`);
  },

  // --yes writes each item to its node, --no drops it; either way it leaves the inbox.
  answer() {
    const d = domain();
    if (!o.yes === !o.no) fail('answer needs --yes or --no');
    const ids = new Set(pos.slice(1));
    S.withLock(S.inboxFile(d), () => {
      const inbox = S.readInbox(d);
      const picked = inbox.filter((i) => ids.has(i.id));
      if (picked.length !== ids.size) fail(`not in the inbox: ${[...ids].filter((id) => !picked.some((i) => i.id === id)).join(', ')}`);
      // Every item is applied in memory first; nothing is written unless all of them apply.
      const yes = o.yes ? picked : [];
      const files = [...new Set(yes.map((it) => S.nodeFile(d, it.node)))].sort();
      const lockAll = (fs, fn) => (fs.length ? S.withLock(fs[0], () => lockAll(fs.slice(1), fn)) : fn());
      lockAll(files, () => {
        const plan = new Map();
        for (const it of yes) {
          const file = S.nodeFile(d, it.node);
          plan.set(file, nodeText(d, it, plan.get(file) ?? S.readText(file)));
        }
        for (const [file, text] of plan) S.writeText(file, text);
      });
      S.writeInbox(d, inbox.filter((i) => !ids.has(i.id)));
    });
    console.log(`${ids.size} item(s) ${o.yes ? 'saved' : 'dropped'}`);
  },

  // Parked idea: an explicit --domain writes the domain's parked.md (#480: in a worktree the repo's file went with
  // it); without one, rodu when this folder has a rodu workspace, else .onscope/parked.md in the repo.
  park() {
    const idea = val(pos[0], 'idea');
    if (o.thread && !o.domain) fail('--thread needs --domain');
    // --cwd is free text: a real folder below HOME, resolved through links, or nothing is written.
    const below = (p) => S.real(p).startsWith(S.real(home()) + sep);
    if (o.cwd !== undefined && !(existsSync(resolve(o.cwd)) && statSync(resolve(o.cwd)).isDirectory() && below(o.cwd))) fail('--cwd must be an existing folder below HOME');
    const cwd = S.real(resolve(o.cwd || process.cwd()));
    // RODU_DIR counts only when it holds cwd and sits below HOME.
    const rd = process.env.RODU_DIR && S.real(process.env.RODU_DIR);
    const inRodu = rd && !S.atOrAboveHome(rd) && (S.real(cwd) === rd || S.real(cwd).startsWith(rd + sep));
    const rodu = !o.domain && (inRodu || up(cwd, '.rodu')) && roduOnPath();
    const repo = !o.domain && gitTop(cwd);
    const file = rodu ? null : repo ? join(repo, '.onscope', 'parked.md') : join(S.domainDir(domain(o.domain ?? fail('no repo here: name the domain with --domain'))), 'parked.md');
    const line = `- [ ] ${S.stamp().date} ${idea}${o.from ? ` (from: ${val(o.from, 'from')})` : ''}\n`;
    // The thread card first: it checks the domain and thread ownership before anything is written.
    // --thread needs --domain, so its card is always in the domain's parked.md.
    if (o.thread) {
      pos.splice(0, 2, o.domain, o.thread);
      // Only the card is written: every other thread edit given to park (a --park of its own and a --take too) is
      // dropped and said, never passed on.
      const drop = [...EDITS, 'note', 'take'].filter((k) => o[k] !== undefined);
      if (drop.length) console.log(`park --thread writes only the card; not written: --${drop.join(', --')}`);
      Object.assign(o, Object.fromEntries(drop.map((k) => [k, undefined])), { park: [`${idea} (card: parked.md)`] });
      cmds.thread();
    }
    if (rodu) console.log(`rodu is set up here: add the card with: rodu add ${JSON.stringify(idea)}`);
    else {
      appendPlain(dirname(file), line);
      console.log(`parked in ${file}`);
    }
  },
};

// domain.md's folders: list as written, and the text with it rewritten to these entries.
const listedFolders = (text) => [S.frontmatter(text).folders].flat().filter((f) => typeof f === 'string' && f);
function setFolders(text, folders) {
  return text.replace(/^folders:.*(?:\n[ \t]+- .*)*/m, `folders:${folders.map((f) => `\n  - ${f}`).join('')}`);
}

// The top of a real git repository (git itself says so; a folder named .git is not enough), below HOME.
function gitTop(cwd) {
  try {
    const top = S.real(execFileSync('git', ['-c', 'core.fsmonitor=false', 'rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim());
    // below HOME, holding cwd, with its own .git: a core.worktree pointing elsewhere is not this repo
    return top.startsWith(S.real(home()) + sep) && (cwd === top || cwd.startsWith(top + sep)) && existsSync(join(top, '.git')) ? top : null;
  } catch {
    return null;
  }
}

// Append one line to <dir>/parked.md. No link anywhere on the path
// is followed: each part is checked with lstat and the file is opened with O_NOFOLLOW.
function appendPlain(dir, line) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'parked.md');
  for (const [p, isDir] of [[dir, true], [file, false]]) {
    let st = null;
    try {
      st = lstatSync(p);
    } catch {} // not there yet
    if (st && (st.isSymbolicLink() || (isDir ? !st.isDirectory() : !st.isFile()))) fail(`refusing ${p}: it is a link or not a plain ${isDir ? 'folder' : 'file'}`);
  }
  const fd = openSync(file, constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW, 0o644);
  try {
    const a = fstatSync(fd);
    const b = lstatSync(join(S.real(dir), 'parked.md')); // the file we hold is the one at the checked path
    if (a.dev !== b.dev || a.ino !== b.ino) fail(`refusing ${file}: it changed while it was opened`);
    writeSync(fd, line);
  } finally {
    closeSync(fd);
  }
}

// Who still holds a thread whose map owner is session slug `owner`, or '': sessions.mjs threadHolder, as worker.mjs
// reads it, with the taker (session `me`) left out. It never imports the master (docs/formats.md).
// - The owner session holds it while it runs (interactive or bg, its pid alive), the master included. One exception:
//   the taker is the master of every worker the registry has for that session, and has moved them all to other threads
//   (--rethread): the master takes its thread back.
// - An ended owner holds nothing. An unreadable registry counts as none, so a live owner still holds.
function holderOf(owner, id, me) {
  const slug = (x) => (typeof x === 'string' && x ? S.sessionSlug(x) : '');
  const label = (x) => S.oneLine(String(x), 80);
  let ws = quiet(() => readJson(join(dataDir(), 'workers.json')))?.workers; // not JSON, or unreadable: as if missing
  ws = (Array.isArray(ws) ? ws : []).filter((w) => w && typeof w === 'object');
  let ls;
  const live = () => (ls ??= liveSessions());
  // The taker's own entry: its registry session, or a live background session of its name started since its `started`
  // (startedJobs: a job its start left unbound, or the worker running under a new id while workers.json keeps the old
  // one); a session opened by hand in its worktree is not that worker.
  const self = (w) => slug(w.session) === me || startedJobs(w, live()).some((s) => slug(s.sessionId) === me);
  const h = threadHolder(id, { workers: ws, except: self, isOwner: (s) => slug(s.sessionId) === owner, live });
  const w = h?.worker;
  if (w && !w.session) return `worker ${label(w.name)}, whose session is not bound yet while its start or its job runs`;
  if (w?.kind === 'bg') return `background worker ${label(w.name)} (session ${slug(w.session)}), which is registered on it until it is closed`;
  if (w?.kind === 'adopted' && !live().some((s) => slug(s.sessionId) === slug(w.session))) {
    // The taker runs in its worktree under another id: likely that worker after the owner's /clear, whose own writes
    // are refused until the master binds the new id (master review 6). The refusal names that bind.
    const now = typeof w.worktree === 'string' && w.worktree ? live().find((s) => slug(s.sessionId) === me && typeof s.cwd === 'string' && under(real(s.cwd), real(w.worktree))) : undefined;
    if (now) return `adopted worker ${label(w.name)}, registered under session ${slug(w.session)}, which is gone; this session runs in its worktree under a new id, likely it after /clear: the master binds it with worker.mjs --bind ${label(w.name)} --adopt ${label(now.sessionId)}`;
    return `adopted worker ${label(w.name)} (session ${slug(w.session)}), which is registered on it with no live session: the master's worker.mjs --end ${label(w.name)} frees it, or --bind ${label(w.name)} --adopt <its new session id> rebinds it`;
  }
  if (w) return `worker ${label(w.name)} (session ${slug(w.session)}), which is still running`;
  const mine = ws.filter((x) => slug(x.session) === owner);
  if (mine.length && mine.every((x) => slug(x.master) === me && typeof x.thread === 'string' && threadId(x.thread) !== id)) return '';
  const s = h?.session;
  return s ? `session ${typeof s.name === 'string' && s.name ? `${label(s.name)} (${owner})` : owner}, which is still running` : '';
}

function threads(d) {
  const dir = join(S.domainDir(d), 'threads');
  return S.listFiles(dir).map((n) => {
    const t = S.readText(join(dir, n));
    const f = S.frontmatter(t);
    return { name: n.slice(0, -3), status: f.status, updated: f.updated, destination: /^\*\*Destination:\*\* ?(.*)$/m.exec(t)?.[1] || '' };
  });
}

function nodeText(d, it, text) {
  const [type, name] = [it.node.split(':')[0], it.node.slice(it.node.indexOf(':') + 1)];
  text ||= `---\nid: ${it.node}\ntype: ${type}\ndomain: ${d}\naliases: []\nlinks: []\n---\n# ${name}\n\n## Facts\n`;
  const { date } = S.stamp();
  if (it.kind === 'fact') {
    text = section(text, 'Facts', [`- [${date} → ${/^\d{4}-\d{2}-\d{2}$/.test(it.until || '') ? it.until : ''}] ${it.text}`, `  source: ${it.source}`], true);
  } else if (it.kind === 'link') {
    // The braces hold one link: type and source lose characters that could end or split it, and a hand source is never the retired code scan's (prune would take it).
    const type = /^[\w-]+$/.test(it.type || 'relates-to') ? it.type || 'relates-to' : fail(`bad link type ${JSON.stringify(it.type)}`);
    const source = String(it.source).replace(/[{},]/g, ' ').trim();
    if (source.startsWith('scan@')) fail('a scan@ source is the retired code scan\'s; propose it from the chat or the owner');
    const line = `  - {to: ${nodeId(d, it.to)}, type: ${type}, source: ${source}}`;
    text = text.replace(/^links:.*$/m, (l) => `links:${l.slice(6).trim() === '[]' ? '' : l.slice(6)}\n${line}`);
  } else {
    const lines = text.split('\n');
    const hits = lines.flatMap((l, i) => (S.FACT.exec(l) && !S.FACT.exec(l)[3].startsWith('~~') && S.FACT.exec(l)[3].includes(it.text) ? [i] : []));
    if (!hits.length) fail(`no current fact on ${it.node} contains "${it.text}"`);
    if (hits.length > 1) fail(`${hits.length} current facts on ${it.node} contain "${it.text}"; propose a longer part of the one to retire`);
    const k = hits[0];
    const m = S.FACT.exec(lines[k]);
    lines[k] = `- [${m[1]} → ${date}] ~~${m[3]}~~`;
    let j = k + 1;
    while (j < lines.length && /^\s+\S/.test(lines[j])) j++;
    if (it.by) lines.splice(j, 0, `  superseded-by: ${it.by}`);
    text = lines.join('\n');
  }
  return text;
}

// The nearest folder at or above dir holding name; returns its path. The walk stops below HOME
// (real paths): a dotfiles repo or workspace at HOME or above it never counts as this project's.
function up(dir, name) {
  for (let d = S.real(dir); ; d = dirname(d)) {
    if (S.atOrAboveHome(d)) return null;
    if (existsSync(join(d, name))) return join(d, name);
    if (dirname(d) === d) return null;
  }
}

// rodu is set up only when an executable `rodu` file is on PATH.
function roduOnPath() {
  return (process.env.PATH || '').split(delimiter).some((p) => {
    try {
      accessSync(join(p, 'rodu'), constants.X_OK);
      return p && statSync(join(p, 'rodu')).isFile();
    } catch {
      return false;
    }
  });
}

// Each command's positionals, the form it takes and the options it takes. One positional past the count is refused
// before anything runs, never dropped ('park onscope "<text>"' saved 'onscope' as the idea and lost the text,
// 2026-11-17); search, asked and answer take any number of words or ids. An option another command takes is
// refused too, never ignored ('thread <name> --domain <domain>' read the name as the domain, #360).
const THREAD_OPTS = ['session', ...EDITS, 'waiting-was', 'note', 'take'];
const FORMS = {
  domains: [0, 'domains', []],
  init: [1, 'init <domain> [--kind tech|non-tech] [--folder <path>] [--alias <name>]', ['kind', 'folder', 'alias']],
  unbind: [1, 'unbind <domain> --folder <path>', ['folder']],
  bind: [1, 'bind <domain> --session <id>', ['session']],
  overview: [1, 'overview <domain>', []],
  show: [2, 'show <domain> <node | thread:<name>>', []],
  search: [Infinity, 'search <domain> <words>…', []],
  prune: [0, 'prune [--yes] (what the retired code scan left, in every domain)', ['yes']],
  thread: [2, 'thread <domain> <name> --session <id> [--next "<text>"] [--decision "<text>"] … (each value goes after its flag, quoted)', THREAD_OPTS],
  propose: [1, 'propose <domain> (the items as JSON on stdin or --items)', ['items', 'session']],
  asked: [Infinity, 'asked <domain> <id>… --session <id>', ['session']],
  inbox: [1, 'inbox <domain>', []],
  answer: [Infinity, 'answer <domain> <id>… --yes|--no', ['yes', 'no']],
  park: [1, 'park "<idea>" [--domain <domain>] [--thread <name>] [--from "<text>"] (the idea is one quoted argument; the domain goes in --domain)', ['domain', 'thread', 'from', 'cwd', 'session']],
};
// park --thread also takes the thread flags, drops them and says so (cmds.park), so they are no error there; without
// --thread they would be lost unsaid, so they are refused. Help leaves them out.
const accepted = (c) => (c === 'park' && o.thread ? [...FORMS.park[2], ...THREAD_OPTS] : FORMS[c][2]);
// What each option takes and does, for --help.
const HELP = {
  session: '<id>  this session\'s id: a thread is written by its owner session',
  next: '"<text>"  the next step (replaces Next)',
  destination: '"<text>"  what exists at the end, in the user\'s words (the old one moves to Decisions)',
  check: '"<text>"  the Check line (⏳, ✅ or ⚠️ with the gap)',
  status: 'in-progress|waiting|done|parked',
  waiting: '"<question> [choice 1 | choice 2]"  one per open question, all of them in each call (it replaces the open ones); "" clears them',
  'waiting-was': '"<waiting_on_owner as read>"  with --waiting: write nothing when the thread\'s line is another by now (for scripts)',
  decision: '"<text>"  appended to Decisions (may repeat)',
  blocker: '"<text>"  replaces Blockers (may repeat)',
  park: '"<idea>"  appended to the thread\'s Parked (may repeat)',
  done: '"<item>[ | <check and its result>]"  a done-list item, ticked by a passing check (may repeat; "" clears)',
  note: '"<text>"  appended to Notes; any session may add one (may repeat)',
  nodes: 'a,b  the node ids the thread touches',
  title: '"<text>"  the title of a new thread',
  take: 'take the thread over from an owner that no longer holds it (needs --session)',
  kind: 'tech|non-tech',
  folder: '<path>  a project folder of the domain (may repeat)',
  alias: '<name>  another name for the domain (may repeat)',
  items: '\'<JSON array>\'  the items, instead of stdin',
  yes: 'answer: save the items to their nodes; prune: move the nodes to the Trash',
  no: 'drop the items',
  domain: '<domain>  the domain (with --thread, or outside a repo)',
  thread: '<name>  also add the card to this thread\'s Parked',
  from: '"<text>"  where the idea came from',
  cwd: '<path>  the folder to park from (default: the current one)',
};
const usage = () => `usage:\n${Object.values(FORMS).map(([, form]) => `  map.mjs ${form}`).join('\n')}\nmap.mjs <command> --help lists a command's options; see skills/map/SKILL.md`;
const help = (c) => {
  if (!Object.hasOwn(FORMS, c)) return usage();
  const opts = FORMS[c][2];
  return `usage: map.mjs ${FORMS[c][1]}\n${opts.length ? `options:\n${opts.map((k) => `  --${k} ${HELP[k]}`).join('\n')}` : `${c} takes no options`}`;
};
// The refusal of an option this command does not take, naming the ones it does: one line, like every refusal.
// The flag is shown as given (--domain, -x).
const notTaken = (c, flag) => {
  if (!Object.hasOwn(FORMS, c)) return `unknown option ${flag}; map.mjs --help lists the commands. Nothing was written.`;
  const [, form, opts] = FORMS[c];
  const first = flag === '--domain' && form.startsWith(`${c} <domain>`) ? ` (the domain is its first argument: ${form.split(/ [-[(]/)[0]})` : '';
  return `${c} takes no ${flag}${first}; ${opts.length ? `its options: --${opts.join(', --')}` : 'it takes no options'}. Nothing was written.`;
};

try {
  const c = cmd === 'help' ? pos[0] : cmd;
  if (o.help || cmd === 'help') console.log(help(c));
  else await main();
} catch (err) {
  console.error(`map: ${err.message}`);
  process.exitCode = 1;
}

async function main() {
  // node's own text for a flag with no value ("Option '--next <value>' argument missing"), with the fix.
  if (parsed.bad) fail(parsed.bad.flag ? notTaken(cmd, parsed.bad.flag) : `${parsed.bad.msg}: put the value right after the flag, quoted${Object.hasOwn(FORMS, cmd) ? ` (usage: map.mjs ${FORMS[cmd][1]})` : ''}. Nothing was written.`);
  if (twice) fail(`--${twice} was given more than once; it takes one value (only --${MANY.join(', --')} may repeat). Nothing was written.`);
  if (!Object.hasOwn(cmds, cmd)) fail(usage());
  const [max] = FORMS[cmd];
  const opts = accepted(cmd);
  const stray = parsed.tokens.find((t) => t.kind === 'option' && !opts.includes(t.name));
  if (stray) fail(notTaken(cmd, stray.rawName));
  if (pos.length > max) fail(`${cmd} got ${pos.length - max} extra argument(s) (${pos.slice(max).map((p) => JSON.stringify(S.oneLine(p, 60))).join(' ')}). Nothing was written.\nusage: map.mjs ${FORMS[cmd][1]}`);
  await cmds[cmd]();
}
