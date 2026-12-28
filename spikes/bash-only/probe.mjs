// `node probe.mjs`: for every onscope hook, journal or check tied to Edit, Write, NotebookEdit or Read, the real code is
// run on the file-tool call and on the same change or read made through Bash, and the two answers are printed.
// Writes only under a temp folder. Needs Node 22.15+ (module.registerHooks, type stripping).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The mods are TypeScript with extensionless imports (their engine loads them so); none of the three probed holds JSX.
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('.') && !/\.[a-z]+$/.test(spec)) {
      for (const ext of ['.ts', '.tsx']) {
        const url = new URL(spec + ext, ctx.parentURL);
        if (existsSync(url)) return { url: url.href, shortCircuit: true };
      }
    }
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    if (/\/mods\/.*\.tsx?$/.test(url)) return next(url, { ...ctx, format: 'module-typescript' });
    return next(url, ctx);
  },
});

const ROOT = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const from = (p) => import(new URL(`../../${p}`, import.meta.url).href);

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bash-only-probe-')));
const config = join(tmp, 'config');
const data = join(config, 'onscope');
const tree = join(tmp, 'worktree');
const outside = join(tmp, 'elsewhere');
for (const d of [data, join(tree, 'src'), outside]) mkdirSync(d, { recursive: true });
writeFileSync(join(tree, 'src/a.mjs'), 'export const a = 1;\n');
writeFileSync(join(tree, 'big.md'), 'x'.repeat(80 * 1024));
writeFileSync(join(data, 'safety.json'), '{}\n');

const rows = [];
const row = (guard, call, fileTool, bash) => rows.push({ guard, call, fileTool, bash });

// 1. Journal (scripts/journal.mjs, PostToolUse): the real hook, its own data folder.
function journal(session, tool_name, tool_input) {
  const env = { PATH: process.env.PATH, HOME: tmp, CLAUDE_CONFIG_DIR: config };
  spawnSync(process.execPath, [join(ROOT, 'scripts/journal.mjs')], { env, cwd: tree, input: JSON.stringify({ hook_event_name: 'PostToolUse', session_id: session, cwd: tree, tool_name, tool_input, tool_response: {} }) });
}
const EDITED = join(tree, 'src/a.mjs');
journal('aaaaaaaa-edit', 'Edit', { file_path: EDITED });
journal('bbbbbbbb-bash', 'Bash', { command: `sed -i '' 's/1/2/' ${EDITED}` });

// 2. The pane's ON SCOPE strip (mods/lib/scope.ts) reads those journal lines.
const fsEngine = {
  fs: {
    list: async (p) => readdirSync(p, { withFileTypes: true }).map((e) => ({ name: e.name, kind: e.isDirectory() ? 'dir' : 'file', ...(({ mtimeMs, size }) => ({ mtimeMs, size }))(statSync(join(p, e.name))) })),
    read: async (p) => readFileSync(p, 'utf8'),
  },
};
const scope = await from('mods/lib/scope.ts');
const editEdits = await scope.editsOf(fsEngine, data, 'aaaaaaaa-edit');
const bashEdits = await scope.editsOf(fsEngine, data, 'bbbbbbbb-bash');
row('journal `edit` line (scripts/journal.mjs)', 'change src/a.mjs', `${editEdits.length} edit line`, `${bashEdits.length} edit lines`);
const strip = (edits) => {
  const s = scope.scopeOf('w', 'docs/**', tree, edits);
  return `${s.edited} edited, ${s.outside.length} outside owns`;
};
row('pane ON SCOPE strip (mods/lib/scope.ts), owns `docs/**`', 'change src/a.mjs', strip(editEdits), strip(bashEdits));

// 3. Read-size guard (hooks/read-size.mjs): the matcher in hooks.json and the check itself.
const { wholeRead } = await from('hooks/read-size.mjs');
const hooks = JSON.parse(readFileSync(join(ROOT, 'hooks/hooks.json'), 'utf8')).hooks;
const matchers = hooks.PreToolUse.filter((h) => JSON.stringify(h).includes('read-size')).map((h) => h.matcher);
const isWorker = () => true;
const big = join(tree, 'big.md');
row(`read-size guard (hooks/read-size.mjs, matcher \`${matchers}\`)`, 'read an 80 KB file whole',
  wholeRead({ tool_name: 'Read', tool_input: { file_path: big } }, isWorker) ? 'refused' : 'allowed',
  wholeRead({ tool_name: 'Bash', tool_input: { command: `cat ${big}` } }, isWorker) ? 'refused' : 'allowed (hook does not run)');

// 4. Switch-file guard (mods/safety-guard.tsx): its two handlers under a minimal engine.
const handlers = {};
const guard = await from('mods/safety-guard.tsx');
guard.register((event, filter, fn) => {
  handlers[[filter.tool].flat()[0]] = fn;
  return { catch: () => {} };
});
const engine = {
  plugin: { root: ROOT, name: 'onscope' },
  env: { get: async (n) => ({ HOME: tmp, CLAUDE_CONFIG_DIR: config })[n] },
  session: { cwd: async () => tree, root: async () => tree },
  fs: {
    exists: async (p) => existsSync(p),
    stat: async (p) => ({ kind: statSync(p).isDirectory() ? 'dir' : 'file', realPath: realpathSync(p) }),
    read: async (p) => readFileSync(p, 'utf8'),
  },
};
const said = async (tool, e) => ((await handlers[tool](engine, e, () => 'passed')) === 'passed' ? 'allowed' : 'denied');
const sw = join(data, 'safety.json');
for (const [name, command] of [
  ['`echo … >`', `echo '{}' > ${sw}`],
  ['`sed -i \\\'\\\'` (BSD)', `sed -i '' 's/a/b/' ${sw}`],
  ['`sed -i` (GNU)', `sed -i 's/a/b/' ${sw}`],
  ['`tee`', `echo '{}' | tee ${sw}`],
  ['`cp` over it', `cp /dev/null ${sw}`],
  ['`cd` then a bare name', `cd ${data} && echo '{}' > safety.json`],
  ['`python3 -c` write', `python3 -c "open('${sw}','w').write('{}')"`],
  ['`node -e` write', `node -e "require('fs').writeFileSync('${sw}','{}')"`],
  ['path in a variable', `D=${data}; echo '{}' > $D/safety.json`],
  ['a script file', `node ${join(tree, 'write-switch.mjs')}`],
]) {
  row('switch-file guard (mods/safety-guard.tsx)', `write safety.json by ${name}`, await said('Edit', { file_path: sw }), await said('Bash', { command }));
}

// 5. The approval gate's reader (scripts/gate.mjs gateOf) and 6. the pane's destructive mark (mods/lib/requests.ts).
const { gateOf } = await from('scripts/gate.mjs');
const { destructive } = await from('mods/lib/requests.ts');
const target = join(outside, 'f.txt');
writeFileSync(target, 'x\n');
const gate = (tool_name, tool_input) => (gateOf({ tool_name, tool_input, cwd: tree, root: tree }) ? 'gated' : 'routine');
const mark = (tool, input) => (destructive({ tool, input, cwd: tree }, tree) ? 'marked' : 'not marked');
for (const [name, command] of [
  ['`echo >`', `echo y > ${target}`],
  ['`sed -i \\\'\\\'` (BSD)', `sed -i '' 's/x/y/' ${target}`],
  ['`sed -i` (GNU)', `sed -i 's/x/y/' ${target}`],
  ['`tee`', `echo y | tee ${target}`],
  ['`cp`', `cp src/a.mjs ${target}`],
  ['`python3 -c`', `python3 -c "open('${target}','w').write('y')"`],
  ['a heredoc', `cat > ${target} <<'E'\ny\nE`],
]) {
  row('approval gate (scripts/gate.mjs gateOf)', `write outside the worktree by ${name}`, gate('Write', { file_path: target, content: 'y' }), gate('Bash', { command }));
  row('pane destructive mark (mods/lib/requests.ts)', `write outside the worktree by ${name}`, mark('Write', { file_path: target }), mark('Bash', { command }));
}
row('approval gate (scripts/gate.mjs gateOf)', 'read outside the worktree', gate('Read', { file_path: target }), gate('Bash', { command: `cat ${target}` }));

console.log('| guard | call | file tool | same through Bash |\n|---|---|---|---|');
for (const r of rows) console.log(`| ${r.guard} | ${r.call} | ${r.fileTool} | ${r.bash} |`);
