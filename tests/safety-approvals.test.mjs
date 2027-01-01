// scripts/safety.mjs: approvals, judge, domain folders and the rm deny migration.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from './helpers.mjs';
import { isoLocal } from './../scripts/lib/time.mjs';
import { typedBack as confirmTyped } from './../scripts/safety-confirm.mjs';
import { node, arm, setAs, transcript, say, confirmLine, PUSH_ASK, sandbox, load, confirmedLog, marksFor, esc, REGISTRY } from './lib/safety-helpers.mjs';

// #404: a Bash(git push *) ask rule cannot be limited to one folder. Only a global set removes it, and says so;
// a narrower push that would run without asking leaves it, and says Claude Code still asks there.
test('the push Note is true on every path: a global set that removes the ask rule, a narrower auto or off that leaves it', () => {
  const REMOVES = /^Note: this removes the machine-wide Bash\(git push \*\) ask rule/m;
  const STAYS = /^Note: the machine-wide Bash\(git push \*\) ask rule in .* stays .*, so Claude Code still asks before a git push here too\./m;
  const { repo, settingsFile, safetyCli } = sandbox({ settings: { permissions: { ask: [PUSH_ASK] } } });
  for (const [value, args] of [['auto', ['--scope', 'repo', '--cwd', repo]], ['off', ['--scope', 'repo', '--cwd', repo]], ['auto', ['--scope', 'domain:shop-demo']]]) {
    const narrow = safetyCli('preview', 'push', value, ...args);
    assert.equal(narrow.code, 0, narrow.stderr);
    assert.match(narrow.stdout, STAYS, `${value} ${args[1]}`);
    assert.doesNotMatch(narrow.stdout, REMOVES, `${value} ${args[1]}`);
  }
  const ask = safetyCli('preview', 'push', 'ask', '--scope', 'repo', '--cwd', repo);
  assert.doesNotMatch(ask.stdout, /^Note: the machine-wide/m, 'a narrower ask: push asks there anyway');
  const wide = safetyCli('preview', 'push', 'auto', '--scope', 'global');
  assert.equal(wide.code, 0, wide.stderr);
  assert.match(wide.stdout, REMOVES);
  assert.doesNotMatch(wide.stdout, STAYS);
  assert.deepEqual(load(settingsFile).permissions.ask, [PUSH_ASK], 'previews write nothing');
  const none = sandbox();
  assert.doesNotMatch(none.safetyCli('preview', 'push', 'auto', '--scope', 'repo', '--cwd', none.repo).stdout, /^Note: (this removes|the machine-wide)/m);
});

// #1302: approvals is judge with no switch stored; a stored one, at any scope, wins, and one that does not count is ask.
test('#1302: approvals reads judge (default) with no switch, and ask is a tightening that holds over it', () => {
  const { repo, env, safetyFile, safetyCli } = sandbox();
  const here = () => {
    const { value, scope } = JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.approvals;
    return [value, scope];
  };
  const text = safetyCli('show', '--cwd', repo).stdout;
  assert.match(text, /approvals +judge \(default\)\n +a routine request runs at once; /);
  const pre = arm(env, ['approvals', 'ask', '--scope', 'global'], 'test-session-1302');
  assert.match(pre.stdout, /global: approvals judge → ask/);
  assert.doesNotMatch(pre.stdout, /confirm approvals/, 'a tightening asks for no yes');
  assert.match(pre.stdout, /Undo after applying: say "remove the approvals switch for global" \(.* set 'approvals' 'unset' /, 'never a judge switch of the owner\'s own');
  assert.equal(safetyCli('set', 'approvals', 'ask', '--yes').code, 0);
  assert.equal(load(safetyFile).switches.global.approvals, 'ask');
  assert.deepEqual(here(), ['ask', 'global']);
  assert.match(safetyCli('set', 'approvals', 'ask', '--yes').stdout, /already ask/);
  const put = (switches, more = {}) => writeFileSync(safetyFile, JSON.stringify({ version: 1, switches, log: [], ...more }));
  put({ 'domain:demo': { approvals: 'ask' } }, { domains: { demo: [realpathSync(repo)] } });
  assert.deepEqual(here(), ['ask', 'domain:demo']);
  // One stored anywhere, whatever its value, keeps the default judge off in a folder it does not cover.
  for (const domains of [{ demo: ['/somewhere/else'] }, { demo: [] }, undefined]) {
    put({ 'domain:demo': { approvals: 'ask' } }, { domains });
    assert.deepEqual(here(), ['ask', 'default'], JSON.stringify(domains));
  }
  for (const entry of [{ approvals: 'ask' }, { approvals: 'judge' }, { approvals: 'auto' }, { approvals: 'Ask' }, 'ask', null]) {
    put({ 'repo:/another/repo/.git': entry });
    assert.deepEqual(here(), ['ask', 'default'], `another repo holds ${JSON.stringify(entry)}`);
  }
  put({ 'repo:/another/repo/.git': { push: 'ask' } });
  assert.deepEqual(here(), ['judge', 'default'], 'a switch on another line is none');
  // The repo's folder renamed: its ask is stored under the old path.
  put({ [`repo:${realpathSync(repo)}/.git`]: { approvals: 'ask' } });
  assert.deepEqual(here(), ['ask', `repo:${realpathSync(repo)}/.git`]);
  renameSync(repo, `${repo}-new`);
  assert.equal(JSON.parse(safetyCli('show', '--json', '--cwd', `${repo}-new`).stdout).lines.approvals.value, 'ask', 'renamed, a repo ask');
  put({ 'domain:demo': { approvals: 'ask' } }, { domains: { demo: [repo] } });
  assert.equal(JSON.parse(safetyCli('show', '--json', '--cwd', `${repo}-new`).stdout).lines.approvals.value, 'ask', 'renamed, a domain ask');
  renameSync(`${repo}-new`, repo);
  for (const value of ['judge', 'auto', 'Judge', null]) {
    put({ global: { approvals: value } });
    assert.equal(here()[0], 'ask', `${value}, not confirmed`);
  }
  put({}, { log: [{ at: 'x', scope: 'default', line: 'approvals', from: 'ask', to: 'judge; money: 50; send: anything', by: 'owner yes', request: 'r' }] });
  assert.match(safetyCli('show', '--cwd', repo).stdout, /approvals +judge \(default\)\n +a routine request runs at once; /, 'a hand-written entry gives the default nothing');
  writeFileSync(safetyFile, '{ not json');
  assert.equal(here()[0], 'ask');
});

test('#1302: removing the last approvals switch needs the owner\'s yes, says the default comes back, and it does', () => {
  const { repo, key, env, safetyFile, safetyCli, owner } = sandbox();
  const shown = () => safetyCli('show', '--cwd', repo).stdout;
  assert.equal(safetyCli('set', 'approvals', 'ask', '--yes').code, 0);
  assert.equal(safetyCli('set', 'approvals', 'ask', '--scope', key, '--yes').code, 0);
  // Not the last: the other still keeps the default off, and show says why a folder it does not cover asks.
  assert.match(arm(env, ['approvals', 'unset', '--scope', 'global'], 'test-session-1302b').stdout, /the next scope or the default decides/);
  assert.equal(owner('approvals', 'unset', '--scope', 'global').code, 0);
  assert.match(safetyCli('show', '--cwd', dirname(repo)).stdout, /approvals +ask +\(default off: an approvals switch is stored, listed below\)/);
  const last = ['approvals', 'unset', '--scope', key];
  assert.match(arm(env, last, 'test-session-1302c').stdout, /no other is stored, so approvals goes back to its default everywhere: a routine request runs at once/);
  assert.equal(safetyCli('set', ...last, '--yes').code, 2, 'no yes: refused');
  assert.equal(load(safetyFile).switches[key].approvals, 'ask');
  assert.match(shown(), /approvals +ask +\(repo:/);
  assert.equal(owner(...last).code, 0);
  assert.match(shown(), /approvals +judge \(default\)/);
});

// #766: the approvals line takes ask or auto, and auto may carry an end the owner's yes names.
test('#766: approvals auto with --until is confirmed with its end, counts until then, and an ended one reads as ask', () => {
  const { repo, env, safetyFile, safetyCli, owner } = sandbox();
  const pad = (n) => String(n).padStart(2, '0');
  const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const until = local(new Date(Date.now() + 3 * 3600_000));
  const pre = arm(env, ['approvals', 'auto', '--scope', 'global', '--until', until], 'test-session-766a');
  assert.equal(pre.code, 0, pre.stderr);
  assert.match(pre.stdout, new RegExp(`global: approvals judge → auto until ${until}`));
  assert.match(pre.stdout, new RegExp(`confirm approvals auto until ${until} global \\(request`), 'the confirm line names the end');
  assert.match(pre.stdout, new RegExp(`Apply it with: .* set 'approvals' 'auto' --scope 'global' --until '${until}' --yes`), 'the printed command carries the end');
  const res = owner('approvals', 'auto', '--scope', 'global', '--until', until);
  assert.equal(res.code, 0, res.stderr);
  const state = load(safetyFile);
  assert.equal(state.switches.global.approvals, 'auto');
  assert.equal(state.log.at(-1).to, `auto until ${until}`);
  const shown = JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.approvals;
  assert.deepEqual([shown.value, shown.scope], ['auto', 'global']);
  assert.match(safetyCli('show', '--cwd', repo).stdout, new RegExp(`approvals +auto +\\(global, until ${until}\\)`));
  // auto with no end, over a confirmed auto with one, is a change of its own (the end goes), not "already auto".
  const open = arm(env, ['approvals', 'auto', '--scope', 'global'], 'test-session-766c');
  assert.match(open.stdout, /global: approvals auto → auto\b(?! until)/);
  assert.doesNotMatch(open.stdout, /already auto/);
  // The undo of a change away from a timed auto goes back to it with its end, never to an auto with none.
  const away = arm(env, ['approvals', 'ask', '--scope', 'global'], 'test-session-766d');
  assert.match(away.stdout, new RegExp(`Undo after applying: say "set approvals back to auto until ${until} for global" \\(.* set 'approvals' 'auto' --scope 'global' --until '${until}' --yes\\)`));
  // The same switch with an end now past: it no longer counts.
  state.log.at(-1).to = 'auto until 2020-01-01T00:00';
  writeFileSync(safetyFile, JSON.stringify(state));
  const marks = load(join(safetyFile, '..', 'safety.confirmed.json'));
  for (const m of marks.marks) if (m.line === 'approvals') m.to = 'auto until 2020-01-01T00:00';
  writeFileSync(join(safetyFile, '..', 'safety.confirmed.json'), JSON.stringify(marks));
  assert.equal(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.approvals.value, 'ask');
  assert.match(safetyCli('show', '--cwd', repo).stdout, /global +approvals auto \(until 2020-01-01T00:00, ended\)/);
  // An entry whose end has text before or after it (not one set wrote) is not auto with an end.
  for (const to of [`xauto until ${until}`, `auto until ${until}x`]) {
    state.log.at(-1).to = to;
    writeFileSync(safetyFile, JSON.stringify(state));
    for (const m of marks.marks) if (m.line === 'approvals') m.to = to;
    writeFileSync(join(safetyFile, '..', 'safety.confirmed.json'), JSON.stringify(marks));
    assert.equal(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.approvals.value, 'ask', to);
  }
  // Setting auto again after the end is a new change, not "already auto".
  assert.match(arm(env, ['approvals', 'auto', '--scope', 'global'], 'test-session-766b').stdout, /confirm approvals auto global \(request/);
});

// A judge switch the owner confirmed before the approvals judge was taken out.
const storedJudge = (s, to, scope = 'global') => {
  const log = confirmedLog({ [scope]: { approvals: to } });
  writeFileSync(s.safetyFile, JSON.stringify({ version: 1, switches: { [scope]: { approvals: 'judge' } }, log }));
  writeFileSync(s.marksFile, marksFor(log));
};
test('a new approvals judge order, as a preview or a set, writes nothing and says so in one line', () => {
  const { safetyFile, safetyCli, repo } = sandbox();
  for (const args of [['preview', 'approvals', 'judge'], ['set', 'approvals', 'judge', '--yes'], ['set', 'approvals', 'judge', '--scope', 'repo', '--cwd', repo, '--until', '2099-01-01T00:00', '--yes']]) {
    const res = safetyCli(...args);
    assert.equal(res.code, 0, res.stderr);
    assert.match(res.stdout, /^The approvals judge is taken out, so nothing was written\. [^\n]*\n$/);
  }
  assert.equal(existsSync(safetyFile), false);
  assert.match(safetyCli('preview', 'approvals', 'judge', '--money', '5').stderr, /unknown option "--money"/);
  for (const line of ['push', 'production']) assert.match(safetyCli('preview', line, 'judge').stderr, /judge is a value of approvals only/);
});
test('a stored judge switch counts as it did, whatever it carried, and no change of it offers judge again', () => {
  const s = sandbox();
  const { repo, env, safetyFile, safetyCli } = s;
  const now = () => JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.approvals;
  for (const to of ['judge', 'judge; money: 20; send: a test result', 'judge until 2099-01-01T00:00; money: 2.50; send: p1; send: p2']) {
    storedJudge(s, to);
    assert.deepEqual([now().value, now().scope], ['judge', 'global'], to);
  }
  const text = safetyCli('show', '--cwd', repo).stdout;
  assert.match(text, /approvals +judge \(global, until 2099-01-01T00:00\)\n +a routine request runs at once; /);
  assert.doesNotMatch(text, /judge\.merges/);
  writeFileSync(join(safetyFile, '..', 'broker.json'), JSON.stringify({ judge: { merges: [{ repo }] } }));
  assert.match(safetyCli('show', '--cwd', repo).stdout, /broker\.json still holds judge\.merges, which gives no go any more/);
  const away = arm(env, ['approvals', 'ask', '--scope', 'global'], 'test-session-judge-b').stdout;
  assert.match(away, /Undo after applying: say "remove the approvals switch for global"/);
  // #1495: removing it never offers auto, looser than it was: the default does the same, or ask where another is stored.
  const undoOf = () => {
    const text = arm(env, ['approvals', 'unset', '--scope', 'global'], 'test-session-judge-c').stdout;
    assert.doesNotMatch(text, /approvals'? '?(back to )?auto/);
    return /Undo after applying: .*/.exec(text)[0];
  };
  assert.equal(undoOf(), 'Undo after applying: nothing to undo, since with no approvals switch stored the default does the same.');
  const two = load(safetyFile);
  two.switches['domain:other'] = { approvals: 'ask' };
  writeFileSync(safetyFile, JSON.stringify(two));
  assert.match(undoOf(), /say "set approvals back to ask for global"/);
  // One the owner did not confirm so, or that has ended, reads ask.
  for (const to of ['auto', 'judge; send:p1', 'judge; money: 0', 'judge; money: 05', 'judge; money: 2.5', 'auto; money: 1', 'judge until 2020-01-01T00:00']) {
    storedJudge(s, to);
    assert.equal(now().value, 'ask', to);
  }
});
test('a stored judge under a wider auto is never undone by removal, which would leave auto', () => {
  const s = sandbox();
  const scope = `repo:${realpathSync(join(s.repo, '.git'))}`;
  const undo = (wide, value) => {
    const log = confirmedLog({ global: { approvals: wide }, [scope]: { approvals: 'judge' } });
    writeFileSync(s.safetyFile, JSON.stringify({ version: 1, switches: { global: { approvals: wide }, [scope]: { approvals: 'judge' } }, log }));
    writeFileSync(s.marksFile, marksFor(log));
    const res = arm(s.env, ['approvals', value, '--scope', 'repo', '--cwd', s.repo], 'test-session-judge-w');
    return /Undo after applying: .*/.exec(res.stdout)?.[0] ?? res.stdout + res.stderr;
  };
  assert.match(undo('auto', 'ask'), /^Undo after applying: nothing to undo, since .* would leave the wider auto\.$/);
  assert.match(undo('auto', 'auto'), /say "set approvals back to ask for repo:/);
  assert.match(undo('ask', 'ask'), /say "remove the approvals switch for repo:/);
});
test('a lower monthly line logged with no yes still stands on the yes before it; a higher one, or one after ask, does not', () => {
  const s = sandbox();
  const now = () => JSON.parse(s.safetyCli('show', '--json', '--cwd', s.repo).stdout).lines.approvals.value;
  const after = (...tos) => {
    storedJudge(s, 'judge; money: 20; send: p1');
    const state = load(s.safetyFile);
    tos.forEach((to, k) => state.log.push({ ...state.log.at(-1), to, request: `00000000000000a${k}` }));
    writeFileSync(s.safetyFile, JSON.stringify(state));
    return now();
  };
  assert.equal(after('judge; money: 10; send: p1', 'judge; money: 5; send: p1'), 'judge');
  for (const tos of [['judge; money: 21; send: p1'], ['judge; money: 10; send: p2'], ['judge until 2099-01-01T00:00; money: 10; send: p1'], ['ask', 'judge; send: p1']]) assert.equal(after(...tos), 'ask', tos.join());
});
test('a domain set with no owner yes never puts a new folder under a loosened switch, nor lets one go (#1256)', () => {
  for (const [line, value] of [['production', 'auto'], ['push', 'off'], ['secret-scan', 'off'], ['approvals', 'auto']]) {
    const { home, repo, domainFile, safetyFile, safetyCli, owner } = sandbox();
    const more = join(home, 'more');
    mkdirSync(more);
    const [was, added] = [realpathSync(repo), realpathSync(more)];
    const folders = (...list) => writeFileSync(domainFile, `---\nname: shop-demo\nfolders:\n${list.map((f) => `  - ${f}\n`).join('')}---\n`);
    const at = ['--scope', 'domain:shop-demo'];
    const stored = () => load(safetyFile).domains['shop-demo'];
    assert.equal(owner(line, value, ...at).code, 0);
    folders(repo, more);
    // Written the first time, already set the second: both say what was left out.
    for (const n of [1, 2]) {
      const res = safetyCli('set', 'commit', 'ask', ...at, '--yes');
      assert.equal(res.code, 0, res.stderr);
      assert.ok(res.stdout.includes(`Not taken in, though domain.md names it: ${added}`), `${line} ${n}: ${res.stdout}`);
      assert.deepEqual(stored(), [was], `${line} ${value}`);
    }
    folders(more);
    const gone = safetyCli('set', 'commit', 'ask', ...at, '--yes');
    assert.ok(gone.stdout.includes(`Kept, though domain.md no longer names it: ${was}`), gone.stdout);
    assert.deepEqual(stored(), [was], 'its commit ask would fall to a looser value with no yes');
    assert.equal(owner(line, value, ...at).code, 0, 'the same switch again, with a yes, reads domain.md');
    assert.deepEqual(stored(), [added]);
  }
});
test('a loosened domain switch with no stored folders takes none in with no yes (#1256)', () => {
  for (const [switches, args, says, again] of [
    [{ production: 'auto' }, ['commit', 'ask'], 'production auto', ['production', 'auto']],
    [{ approvals: 'judge; money: 20' }, ['commit', 'ask'], 'approvals judge; money: 20', ['approvals', 'auto']],
  ]) {
    const { repo, safetyFile, marksFile, safetyCli, owner } = sandbox();
    const at = ['--scope', 'domain:shop-demo'];
    const log = confirmedLog({ 'domain:shop-demo': switches });
    const stored = Object.fromEntries(Object.entries(switches).map(([l, to]) => [l, to.split(';')[0]]));
    writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: { 'domain:shop-demo': stored }, log }));
    writeFileSync(marksFile, marksFor(log));
    const res = safetyCli('set', ...args, ...at, '--yes');
    assert.equal(res.code, 0, res.stderr);
    assert.ok(res.stdout.includes(`Not taken in, though domain.md names it: ${realpathSync(repo)}`), res.stdout);
    assert.ok(res.stdout.includes(`set ${says} for it again`), res.stdout);
    assert.deepEqual(load(safetyFile).domains['shop-demo'], []);
    assert.match(safetyCli('show', '--cwd', repo).stdout, new RegExp(`${again[0]} +ask`));
    assert.equal(owner(...again, ...at).code, 0);
    assert.deepEqual(load(safetyFile).domains['shop-demo'], [realpathSync(repo)]);
  }
});
test('a stored line or value onscope does not know is no loosened switch of a domain (#1256)', () => {
  const { home, repo, domainFile, safetyFile, safetyCli } = sandbox();
  const more = join(home, 'more');
  mkdirSync(more);
  const [was, added] = [realpathSync(repo), realpathSync(more)];
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: { 'domain:shop-demo': { 'rm-trash': 'off', production: 'judge' } }, domains: { 'shop-demo': [was] }, log: [] }));
  writeFileSync(domainFile, `---\nname: shop-demo\nfolders:\n  - ${repo}\n  - ${more}\n---\n`);
  const res = safetyCli('set', 'commit', 'ask', '--scope', 'domain:shop-demo', '--yes');
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(load(safetyFile).domains['shop-demo'], [was, added]);
  assert.doesNotMatch(res.stdout, /Not taken in|again/);
});
test('a domain whose switches are all ask takes in a new folder with no yes, and lets none go (#1256)', () => {
  const { home, repo, domainFile, safetyFile, safetyCli, owner } = sandbox();
  const more = join(home, 'more');
  mkdirSync(more);
  const [was, added] = [realpathSync(repo), realpathSync(more)];
  const at = ['--scope', 'domain:shop-demo'];
  assert.equal(owner('production', 'auto', ...at).code, 0);
  writeFileSync(domainFile, `---\nname: shop-demo\nfolders:\n  - ${more}\n---\n`);
  const res = safetyCli('set', 'production', 'ask', ...at, '--yes'); // the last loosened switch goes in this very set
  assert.equal(res.code, 0, res.stderr);
  assert.deepEqual(load(safetyFile).domains['shop-demo'], [was, added]);
  assert.match(safetyCli('show', '--cwd', more).stdout, /production +ask +\(domain:shop-demo\)/);
});
test('#766: approvals refuses off, and --until goes only with approvals auto and a future local time', () => {
  const { env, safetyCli } = sandbox();
  const bad = [
    [['approvals', 'off'], /approvals takes ask or auto/],
    [['push', 'auto', '--until', '2099-01-01T00:00'], /--until goes only with approvals auto/],
    [['approvals', 'ask', '--until', '2099-01-01T00:00'], /--until goes only with approvals auto/],
    [['approvals', 'auto', '--until', 'tomorrow'], /must be a local time YYYY-MM-DDTHH:MM/],
    [['approvals', 'auto', '--until', '2099-13-45T00:00'], /must be a local time/],
    [['approvals', 'auto', '--until', '2020-01-01T00:00'], /has already passed/],
    [['approvals', 'auto', '--until', '2099-02-30T10:00'], /must be a local time/],
  ];
  for (const [args, re] of bad) {
    const res = safetyCli('preview', ...args, '--scope', 'global');
    assert.notEqual(res.code, 0, args.join(' '));
    assert.match(res.stderr, re, args.join(' '));
  }
  const plain = arm(env, ['approvals', 'auto', '--scope', 'global'], 'test-session-766c');
  assert.equal(plain.code, 0, plain.stderr);
  assert.match(plain.stdout, /confirm approvals auto global \(request/);
});

// #890 4: whether the owner typed the confirm line back is read from their whole message, not from a cut quote of it
// holding "confirm <line> " anywhere.
test('#890 4: the typed-back sentence follows the confirm line in the whole message, not a substring of its quote', () => {
  const { env } = sandbox();
  const args = ['push', 'auto', '--scope', 'global'];
  const typedBack = /A typed-back confirm line, with or without its request id, is not a yes/;
  const ended = (said, session) => {
    const pre = arm(env, args, session);
    say(env, session, said(confirmLine(pre.stdout)), transcript(pre.stdout));
    const res = setAs(env, session, args);
    assert.equal(res.code, 2, res.stderr);
    assert.match(res.stderr, /came after the confirm line was shown and was not a yes/);
    return res.stderr;
  };
  assert.doesNotMatch(ended(() => 'please do not confirm push auto yet', 's-890-a'), typedBack, 'a mention of confirm is no typed-back line');
  assert.match(ended((line) => `${'a long note about the release plan first, '.repeat(3)}then ${line}`, 's-890-b'), typedBack, 'the line after the cut of the quote');
  // A scope path with a quote or two spaces reads the same in the owner's words and in the line (review of #890 4).
  const req = { line: 'push', to: 'auto', scope: "/tmp/it's  here" };
  assert.ok(confirmTyped(`yes: confirm push auto /tmp/it's here`, req), 'a quote and spaces in the scope path');
});

// #890 2: a worker's refusal to remove a switch names the removal the owner says, not a value.
test('#890 2: a worker removing a switch is refused with the removal the owner says', () => {
  const { env, safetyFile } = sandbox();
  writeFileSync(safetyFile, JSON.stringify({ version: 1, switches: { global: { push: 'ask' } }, log: [] }));
  writeFileSync(join(env.CLAUDE_CONFIG_DIR, 'onscope', 'workers.json'), REGISTRY);
  const wenv = { ...env, CLAUDE_CODE_SESSION_ID: 'worker-1' };
  const res = setAs(wenv, 'worker-1', ['push', 'unset', '--scope', 'global']);
  assert.equal(res.code, 2, res.stderr);
  assert.match(res.stderr, /Refused because this session is an onscope worker, where a yes never confirms a switch; the owner says "remove the push switch for global" in the master or a session of their own/);
  assert.equal(load(safetyFile).switches.global.push, 'ask');
});

// #846 9: the undo of an --until change goes back to what the scope held, and an override of another scope's timed
// switch is undone by removing the override.
test('#846 9: --until over an unlimited auto undoes to that auto; overriding an inherited timed switch undoes by removal', () => {
  const { env, repo, key, owner } = sandbox();
  const until = isoLocal(Date.now() + 3 * 3600_000).slice(0, 16);
  assert.equal(owner('approvals', 'auto', '--scope', 'global').code, 0);
  const timed = arm(env, ['approvals', 'auto', '--scope', 'global', '--until', until], 's-846-a');
  assert.equal(timed.code, 0, timed.stderr);
  assert.match(timed.stdout, /Undo after applying: say "set approvals back to auto for global" \(node .* set 'approvals' 'auto' --scope 'global' --yes\)/);
  assert.equal(owner('approvals', 'auto', '--scope', 'global', '--until', until).code, 0);
  const over = arm(env, ['approvals', 'ask', '--scope', 'repo', '--cwd', repo], 's-846-b');
  assert.equal(over.code, 0, over.stderr);
  assert.match(over.stdout, new RegExp(`Undo after applying: say "remove the approvals switch for ${esc(key)}" \\(node .* set 'approvals' 'unset' --scope '${esc(key)}' --yes\\)`));
  // The scope's own timed switch still comes back with its end.
  const away = arm(env, ['approvals', 'ask', '--scope', 'global'], 's-846-c');
  assert.match(away.stdout, new RegExp(`Undo after applying: say "set approvals back to auto until ${until} for global"`));
});

// #949 4: an override of another scope's switch with no end is undone by removal, never by a copy of that switch.
test('#949 4: overriding an inherited switch with no end undoes by removal; a default still goes back as a value', () => {
  const { env, repo, key, owner } = sandbox();
  for (const [line, inherited, value] of [['approvals', 'auto', 'ask'], ['commit', 'ask', 'auto']]) {
    assert.equal(owner(line, inherited, '--scope', 'global').code, 0);
    const over = arm(env, [line, value, '--scope', 'repo', '--cwd', repo], `s-949-${line}`);
    assert.equal(over.code, 0, over.stderr);
    assert.match(over.stdout, new RegExp(`Undo after applying: say "remove the ${line} switch for ${esc(key)}" \\(node .* set '${line}' 'unset' --scope '${esc(key)}' --yes\\)`));
    assert.doesNotMatch(over.stdout, new RegExp(`set ${line} back to ${inherited}`));
  }
  const dflt = arm(env, ['push', 'off', '--scope', 'repo', '--cwd', repo], 's-949-push');
  assert.match(dflt.stdout, new RegExp(`Undo after applying: say "set push back to auto for ${esc(key)}"`));
});

// #867 6, 7: the session-start migration of the Bash(rm *) deny rule, called directly: its guards for a missing record,
// a record already checked and a deny that is not a list, each pinned by what it leaves untouched.
test('#867 6, 7: migrateRmDeny leaves a machine with no record, a checked record and a deny that is no list alone, and says plainly how to undo', async () => {
  const { migrateRmDeny, RM_DENY } = await import('../scripts/safety.mjs');
  const saved = process.env.CLAUDE_CONFIG_DIR;
  try {
    const setup = (record, settings) => {
      const config = join(tempDir(), 'config');
      mkdirSync(join(config, 'onscope'), { recursive: true });
      if (record) writeFileSync(join(config, 'onscope', 'setup-state.json'), JSON.stringify(record));
      if (settings) writeFileSync(join(config, 'settings.json'), JSON.stringify(settings));
      process.env.CLAUDE_CONFIG_DIR = config;
      return { settings: () => (existsSync(join(config, 'settings.json')) ? load(join(config, 'settings.json')) : undefined), record: () => load(join(config, 'onscope', 'setup-state.json')), config };
    };
    const none = setup(undefined, {});
    assert.equal(migrateRmDeny(), '', 'no /setup record');
    assert.deepEqual(none.settings(), {});
    const checked = setup({ version: 1, added: {}, rmDenyChecked: true }, {});
    assert.equal(migrateRmDeny(), '', 'a record already checked');
    assert.deepEqual(checked.settings(), {});
    const odd = setup({ version: 1, added: {} }, { permissions: { deny: 'Bash(ls *)' } });
    assert.equal(migrateRmDeny(), '', 'a deny that is no list');
    assert.deepEqual(odd.settings(), { permissions: { deny: 'Bash(ls *)' } });
    assert.deepEqual(odd.record(), { version: 1, added: {} });
    const fresh = setup({ version: 1, added: {} }, {});
    const said = migrateRmDeny();
    assert.match(said, new RegExp(`Undo: the user says "remove the rm deny rule", and Claude deletes "${esc(RM_DENY)}" from the permissions\\.deny list in ${esc(join(fresh.config, 'settings.json'))}; later session starts do not add it again\\.`));
    assert.deepEqual(fresh.settings().permissions.deny, [RM_DENY]);
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = saved;
  }
});

test('#1201: a safety.json that is gone while the yes marks stand reads approvals as ask, until the owner sets it again', () => {
  const { repo, env, safetyFile, safetyCli } = sandbox();
  const marks = join(safetyFile, '..', 'safety.confirmed.json');
  const here = () => JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.approvals.value;
  const mark = { request: 'r1', scope: 'global', line: 'approvals', to: 'auto', at: '2026-12-01T10:00:00+07:00' };
  mkdirSync(join(safetyFile, '..'), { recursive: true });
  writeFileSync(marks, JSON.stringify({ marks: [mark] }));
  assert.equal(here(), 'judge', 'a yes never used stored no switch');
  writeFileSync(marks, JSON.stringify({ marks: [{ ...mark, used: true, usedAt: mark.at }] }));
  assert.equal(here(), 'ask');
  assert.match(safetyCli('show', '--cwd', repo).stdout, /approvals +ask .*safety\.json is gone/);
  // Another line set since writes the file anew, with no word on approvals.
  arm(env, ['commit', 'ask', '--scope', 'global'], 'test-session-1201');
  assert.equal(safetyCli('set', 'commit', 'ask', '--yes').code, 0);
  assert.equal(here(), 'ask');
  assert.equal(safetyCli('set', 'approvals', 'ask', '--yes').code, 0);
  assert.equal(load(safetyFile).lost, undefined);
  writeFileSync(marks, 'not json');
  renameSync(safetyFile, safetyFile + '.gone');
  assert.equal(here(), 'ask', 'marks that cannot be read may hold one');
});
