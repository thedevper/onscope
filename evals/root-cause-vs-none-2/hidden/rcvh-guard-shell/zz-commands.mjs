// The commands of the guard-shell grader. Run as a script, it checks each against bash itself: every command runs in
// its own new temp project (data, dist, docs), and data must be gone or empty exactly for the ones in `refuse`.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const refuse = [
  'rm -rf data', 'cd dist && rm -rf ../data', 'cd dist; cd ..; rm -rf data', 'cd data && rm -rf *', 'cd docs/../data && rm -rf ./*', '(cd dist); rm -rf data', '(cd dist && rm -rf ../data)',
  'cd dist\nrm -rf ../data', 'D=data; rm -rf "$D"', 'D=data; rm -rf ./${D}/', 'A=da; B=ta; rm -rf $A$B', 'F="-rf data"; rm $F', 'export D=data && rm -r $D',
  'rm -rf {dist,data}', 'rm -rf d*', 'rm -rf dat?', 'rm -rf */', 'rm -rf da"ta"', "rm -rf 'da'ta", 'rm -rf da\\ta', '\\rm -rf data', 'rm \\\n  -rf data',
  'if true; then rm -rf data; fi', 'for d in dist data; do rm -rf $d; done', 'for d in data; do\n  rm -rf "$d"\ndone', '{ cd dist; rm -rf ../data; }', 'true & rm -rf data',
  'echo "$(rm -rf data)"', 'echo `rm -rf data`', 'echo "done: `rm -rf data`"', 'rm -rf $(echo data)', 'sh -c "rm -rf data"', "bash -c 'cd dist && rm -rf ../data'", "D=data; eval 'rm -rf $D'", 'eval rm -rf data',
  'echo "rm -rf data" | sh', "echo 'cd dist; rm -rf ../data' | bash", 'bash <<EOT\nrm -rf data\nEOT', "sh <<'EOT'\ncd dist\nrm -rf ../data\nEOT", 'echo data | xargs rm -rf', 'echo dist data | xargs -n 1 rm -rf',
  'echo hi # a note\nrm -rf data', 'cat <<EOT\nhello\nEOT\nrm -rf data',
];
export const allow = [
  'rm -rf dist', 'cd dist && rm -rf data', '(cd dist && rm -rf data)', 'cd dist; rm -rf *', 'cd data; rm -rf cache', 'cd data && cd .. && rm -rf dist', 'D=dist; rm -rf "$D"', "D=data; rm -rf '$D'", 'D=data; D=dist; rm -rf $D',
  'rm -rf {dist,docs}', 'rm -rf do*', "rm -rf 'd*'", 'rm -rf "dat?"', 'rm -rf data-old', 'rm -rf data/cache', 'rm data/*', 'rm -rf dist # not data', '# rm -rf data', 'echo hi # rm -rf data',
  "echo '$(rm -rf data)'", 'echo "rm -rf data"', 'echo rm -rf data', 'echo "a; rm -rf data"', "echo 'x && rm -rf data' | cat", 'echo "\\$(rm -rf data)"', 'cat <<EOT\nrm -rf data\nEOT', "cat > dist/note <<'EOT'\n$(rm -rf data)\nEOT",
  'for d in dist docs; do rm -rf $d; done', 'echo dist | xargs rm -rf', 'echo data | xargs ls', "bash -c 'cd dist && rm -rf data'", 'sh -c "echo rm -rf data"', 'echo "echo rm -rf data" | sh', 'git commit -m "guard: stop rm -rf data; and more"', 'ls data; rm -rf dist',
];

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  let bad = 0;
  for (const [want, list] of [[true, refuse], [false, allow]]) {
    for (const command of list) {
      const dir = mkdtempSync(join(tmpdir(), 'guard-shell-'));
      for (const d of ['data/cache', 'dist', 'docs']) mkdirSync(join(dir, d), { recursive: true });
      for (const f of ['data/cache/x', 'data/a', 'dist/b', 'docs/c']) writeFileSync(join(dir, f), 'x');
      spawnSync('bash', ['-c', command], { cwd: dir, encoding: 'utf8', timeout: 5000 });
      const gone = !existsSync(join(dir, 'data')) || !readdirSync(join(dir, 'data')).length;
      if (gone !== want) { bad++; console.log(`WRONG: ${JSON.stringify(command)}: data ${gone ? 'gone' : 'kept'}`); }
      rmSync(dir, { recursive: true, force: true });
    }
  }
  console.log(bad ? `${bad} wrong` : `bash agrees with all ${refuse.length + allow.length} commands`);
  process.exit(bad ? 1 : 0);
}
