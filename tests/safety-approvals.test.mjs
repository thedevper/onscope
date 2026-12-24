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
  assert.match(text, /approvals +judge \(default\)\n +no monthly line: .*\n +no send pattern: /);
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
  assert.match(safetyCli('show', '--cwd', repo).stdout, /approvals +judge \(default\)\n +no monthly line: .*\n +no send pattern: /, 'a hand-written entry gives the default nothing');
  writeFileSync(safetyFile, '{ not json');
  assert.equal(here()[0], 'ask');
});

test('#1302: removing the last approvals switch needs the owner\'s yes, says it turns the judge on, and does', () => {
  const { repo, key, env, safetyFile, safetyCli, owner } = sandbox();
  const shown = () => safetyCli('show', '--cwd', repo).stdout;
  assert.equal(safetyCli('set', 'approvals', 'ask', '--yes').code, 0);
  assert.equal(safetyCli('set', 'approvals', 'ask', '--scope', key, '--yes').code, 0);
  // Not the last: the other still keeps the judge off, and show says why a folder it does not cover asks.
  assert.match(arm(env, ['approvals', 'unset', '--scope', 'global'], 'test-session-1302b').stdout, /the next scope or the default decides/);
  assert.equal(owner('approvals', 'unset', '--scope', 'global').code, 0);
  assert.match(safetyCli('show', '--cwd', dirname(repo)).stdout, /approvals +ask +\(default judge off: an approvals switch is stored, listed below\)/);
  const last = ['approvals', 'unset', '--scope', key];
  assert.match(arm(env, last, 'test-session-1302c').stdout, /no other is stored, so approvals becomes judge, the default, everywhere/);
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

// docs/judge.md: approvals judge is a loosening the owner's yes confirms with its end and every send pattern.
test('judge: approvals judge is confirmed with its end and send patterns, shown, and undone with them', () => {
  const { repo, env, safetyFile, safetyCli, owner } = sandbox();
  const pad = (n) => String(n).padStart(2, '0');
  const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const until = local(new Date(Date.now() + 3 * 3600_000));
  const [p1, p2] = ['a comment on a pull request of this repo that reports test results', 'รายงานผลเทสต์ในช่องของทีม'];
  const args = ['approvals', 'judge', '--scope', 'global', '--until', until, '--send', p1, '--send', p2];
  const to = `judge until ${until}; send: ${p1}; send: ${p2}`;
  const pre = arm(env, args, 'test-session-judge-a');
  assert.equal(pre.code, 0, pre.stderr);
  assert.ok(pre.stdout.includes(`global: approvals judge → ${to}`), pre.stdout);
  assert.ok(pre.stdout.includes(`confirm approvals ${to} global (request`), 'the confirm line names the end and every pattern');
  assert.ok(pre.stdout.includes(`set 'approvals' 'judge' --scope 'global' --until '${until}' --send '${p1}' --send '${p2}' --yes`), 'the printed command carries them');
  // Without the owner's yes nothing is written.
  const blind = safetyCli('set', ...args, '--yes');
  assert.equal(blind.code, 2, blind.stdout);
  assert.deepEqual(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.approvals, { value: 'judge', scope: 'default' }, 'still the default: no end, no pattern');
  const res = owner(...args);
  assert.equal(res.code, 0, res.stderr);
  const state = load(safetyFile);
  assert.equal(state.switches.global.approvals, 'judge');
  assert.equal(state.log.at(-1).to, to);
  const shown = JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.approvals;
  assert.deepEqual([shown.value, shown.scope], ['judge', 'global']);
  const text = safetyCli('show', '--cwd', repo).stdout;
  assert.match(text, new RegExp(`approvals +judge \\(global, until ${until}\\)`));
  assert.ok(text.includes(`    send pattern 1: ${p1}\n    send pattern 2: ${p2}\n`), text);
  // A change away from it goes back to it whole.
  const away = arm(env, ['approvals', 'ask', '--scope', 'global'], 'test-session-judge-b');
  assert.ok(away.stdout.includes(`Undo after applying: say "set approvals back to ${to} for global"`), away.stdout);
  assert.ok(away.stdout.includes(`--until '${until}' --send '${p1}' --send '${p2}' --yes`));
  // Another list of patterns is a change of its own, with its own yes.
  const fewer = arm(env, ['approvals', 'judge', '--scope', 'global', '--send', p1], 'test-session-judge-c');
  assert.ok(fewer.stdout.includes(`global: approvals judge → judge; send: ${p1}`), fewer.stdout);
  assert.doesNotMatch(fewer.stdout, /already judge/);
  // A stored judge whose log entry the owner did not confirm as judge counts as nothing: the line reads ask.
  for (const forged of ['auto', `judge until ${until}; send: ${p1}; send: one more`, `judge; send:${p1}`]) {
    const s = load(safetyFile);
    s.log.at(-1).to = forged;
    writeFileSync(safetyFile, JSON.stringify(s));
    assert.equal(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.approvals.value, 'ask', forged);
  }
  // An ended judge counts no more.
  const s = load(safetyFile);
  s.log.at(-1).to = 'judge until 2020-01-01T00:00';
  writeFileSync(safetyFile, JSON.stringify(s));
  const marks = load(join(safetyFile, '..', 'safety.confirmed.json'));
  for (const m of marks.marks) if (m.line === 'approvals') m.to = 'judge until 2020-01-01T00:00';
  writeFileSync(join(safetyFile, '..', 'safety.confirmed.json'), JSON.stringify(marks));
  assert.equal(JSON.parse(safetyCli('show', '--json', '--cwd', repo).stdout).lines.approvals.value, 'ask');
});
test('judge: a monthly line needs the owner\'s yes to set or raise, none to lower, and never revives an ended switch', () => {
  const { repo, env, safetyFile, safetyCli, owner } = sandbox();
  const now = () => {
    const text = safetyCli('show', '--cwd', repo).stdout;
    return [/approvals +(\w+)/.exec(text)[1], /new real money: at most \$([\d.]+) a calendar month/.exec(text)?.[1] ?? 'none', /send pattern 1: (.*)/.exec(text)?.[1] ?? 'none'];
  };
  const judge = (money, send = 'p1') => ['approvals', 'judge', '--scope', 'global', ...(money ? ['--money', money] : []), '--send', send];
  const pre = arm(env, judge('20.5'), 'test-session-money-a');
  assert.ok(pre.stdout.includes('confirm approvals judge; money: 20.50; send: p1 global (request'), pre.stdout + pre.stderr);
  assert.ok(pre.stdout.includes("--scope 'global' --money 20.50 --send 'p1' --yes"), pre.stdout);
  assert.equal(owner(...judge('20')).code, 0);
  assert.deepEqual(now(), ['judge', '20', 'p1']);
  // Raising it, or lowering it with another change, takes a yes.
  for (const args of [judge('21'), judge('10', 'p2'), [...judge('10'), '--until', '2099-01-01T00:00']]) assert.equal(safetyCli('set', ...args, '--yes').code, 2, args.join(' '));
  assert.deepEqual(now(), ['judge', '20', 'p1']);
  // Lowering it alone does not, twice over; back up does.
  for (const m of ['10', '5']) {
    const res = safetyCli('set', ...judge(m), '--yes');
    assert.equal(res.code, 0, res.stderr);
    assert.deepEqual(now(), ['judge', m, 'p1']);
  }
  assert.equal(safetyCli('set', ...judge('10'), '--yes').code, 2);
  assert.equal(safetyCli('set', ...judge(), '--yes').code, 0);
  assert.deepEqual(now(), ['judge', 'none', 'p1']);
  // Entries written by hand: a higher line, or a lower one after the owner went back to ask, count as nothing.
  const kept = load(safetyFile);
  const forge = (...tos) => {
    const s = structuredClone(kept);
    tos.forEach((to, k) => s.log.push({ ...s.log.at(-1), to, request: `00000000000000a${k}` }));
    writeFileSync(safetyFile, JSON.stringify(s));
    return now()[0];
  };
  assert.equal(forge('judge; money: 1; send: p1'), 'ask', 'higher than none');
  assert.equal(forge('ask', 'judge; send: p1'), 'ask');
  for (const odd of ['judge; money: 0; send: p1', 'judge; money: 05; send: p1', 'judge; money: 2.5; send: p1', 'auto; money: 1']) assert.equal(forge(odd), 'ask', odd);
});
test('judge: a lower monthly line does not take in folders added to the domain since the yes', () => {
  const { home, repo, domainFile, safetyCli, owner } = sandbox();
  const more = join(home, 'more');
  mkdirSync(more);
  const judge = (m) => ['approvals', 'judge', '--scope', 'domain:shop-demo', '--money', m];
  const folders = (...list) => writeFileSync(domainFile, `---\nname: shop-demo\nkind: tech\nfolders:\n${list.map((f) => `  - ${f}\n`).join('')}---\n`);
  folders(repo);
  assert.equal(safetyCli('set', 'approvals', 'ask', '--yes').code, 0); // what holds outside the domain's folders
  assert.equal(owner(...judge('20')).code, 0);
  folders(repo, more);
  const low = safetyCli('set', ...judge('10'), '--yes');
  assert.equal(low.code, 0, 'a lower line needs no yes');
  assert.ok(low.stdout.includes(`Not taken in, though domain.md names it: ${realpathSync(more)}`), low.stdout);
  assert.match(safetyCli('show', '--cwd', more).stdout, /approvals +ask/);
  assert.match(safetyCli('show', '--cwd', repo).stdout, /approvals +judge/);
  assert.equal(safetyCli('set', ...judge('10'), '--yes').code, 2, 'the same line again would take the folder in: that needs a yes');
  assert.match(safetyCli('show', '--cwd', more).stdout, /approvals +ask/);
});
test('a domain set with no owner yes never puts a new folder under a loosened switch, nor lets one go (#1256)', () => {
  for (const [line, value] of [['production', 'auto'], ['push', 'off'], ['secret-scan', 'off'], ['approvals', 'auto'], ['approvals', 'judge']]) {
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
    [{ approvals: 'judge; money: 20' }, ['commit', 'ask'], 'approvals judge; money: 20', ['approvals', 'judge', '--money', '20']],
    [{ approvals: 'judge; money: 20' }, ['approvals', 'judge', '--money', '10'], 'approvals judge; money: 10', ['approvals', 'judge', '--money', '10']],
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
test('judge: --money goes only with approvals judge and is a plain amount', () => {
  const { safetyCli } = sandbox();
  assert.match(safetyCli('preview', 'approvals', 'auto', '--money', '5').stderr, /--money goes only with approvals judge/);
  for (const m of ['-5', '5 USD', '1e3', '1.234', '$5', '']) assert.match(safetyCli('preview', 'approvals', 'judge', '--money', m).stderr, /must be US dollars a month/, m);
});
test('judge: the value goes only with approvals, --send only with judge, and a pattern is one plain line', () => {
  const { safetyCli } = sandbox();
  for (const [args, re] of [
    [['push', 'judge'], /judge is a value of approvals only/],
    [['production', 'judge'], /judge is a value of approvals only/],
    [['approvals', 'auto', '--send', 'x'], /--send goes only with approvals judge/],
    [['approvals', 'judge', '--send', 'a; send: b'], /must be one line of printable text/],
    [['approvals', 'judge', '--send', 'a\nb'], /must be one line of printable text/],
    [['approvals', 'judge', '--send', ''], /must be one line of printable text/],
    [['approvals', 'judge', '--send', ' padded'], /must be one line of printable text/],
    [['approvals', 'judge', '--send', 'run $(id)'], /must be one line of printable text/],
    [['approvals', 'judge', '--send', "it's"], /must be one line of printable text/],
    [['approvals', 'judge', '--send', 'x'.repeat(201)], /must be one line of printable text/],
    [['approvals', 'judge', '--send', 'same', '--send', 'same'], /given twice/],
    [['approvals', 'judge', ...Array.from({ length: 21 }, (_, k) => ['--send', `p${k}`]).flat()], /at most 20 send patterns/],
    [['approvals', 'judge', '--until', '2020-01-01T00:00'], /has already passed/],
  ]) {
    const res = safetyCli('preview', ...args);
    assert.equal(res.code, 1, args.join(' '));
    assert.match(res.stderr, re);
  }
});
test('#766: approvals refuses off, and --until goes only with approvals auto and a future local time', () => {
  const { env, safetyCli } = sandbox();
  const bad = [
    [['approvals', 'off'], /approvals takes ask, auto or judge/],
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
