import { expect } from 'claude-code/testing'
import { destructive, parseRequest } from '../../mods/lib/requests'
import type { Request } from '../../mods/lib/requests'
import { QUEUE, NOW, NONCE, START, request, workers, threads, world, texts, pane, test } from './helpers/master-pane-world'

// #679: a push the switch would let run but the own-branch checks refused shows why on its card.
test('a request the broker queued with pushAsks shows the reason on its card; one without shows none', async ($, on) => {
  const parse = (o = {}) => parseRequest('1793471160963-31327', Object.values(request(o))[0]!.text) as Request
  expect(parse({ pushAsks: 'x' }).pushAsks).toBe('x')
  expect(parse({ pushAsks: 7 }).pushAsks).toBeUndefined()
  expect(parse({ pushAsks: 'a\u009b2Jb' }).pushAsks).toBe('a2Jb')
  world(on, { ...request({ input: { command: 'git push origin fix/demo' }, pushAsks: 'branch fix/demo tracks origin/main (upstream of another name): run git branch --unset-upstream' }), ...workers(), ...threads() })
  await $.session.start(START)
  const ui = await $.ui.mount(pane('terminal'))
  const all = await texts(ui)
  expect(all).toContain('ทำไมถาม push: branch fix/demo tracks origin/main (upstream of another name): run git branch --unset-upstream')
  await ui.unmount()
})

// #1422: sed -i was read as no write at all, so its card had no destructive mark.
test('sed -i on a file outside the worker clone is destructive, as cp and a redirect are; inside it is not', () => {
  const CLONE = '/work/clone'
  const why = (command: string) => destructive({ tool: 'Bash', input: { command }, cwd: CLONE } as unknown as Request, CLONE)
  for (const command of ["sed -i '' 's/a/b/' /work/other/f.txt", "sed -i 's/a/b/' /work/other/f.txt", "sed -i.bak -e 's/a/b/' ../other/f.txt", "gsed --in-place 's/a/b/' ~/f.txt", "ls && sudo sed -Ei 's/a/b/' src/a.ts /work/other/f.txt", "sh -c 'sed -i s/a/b/ /work/other/f.txt'", 'cp src/a.ts /work/other/f.txt'])
    expect([command, why(command)]).toEqual([command, 'เขียนนอก clone ของ worker'])
  for (const command of ["sed -i '' 's/a/b/' src/a.ts", "sed -i '/^x/d' src/a.ts", "sed -i -e '/^x/d' /work/clone/src/a.ts", "sed -n '1,5p' /work/other/f.txt", "sed 's/a/b/' /work/other/f.txt",
    // The script, its option's argument and BSD's backup suffix are no files.
    "perl -i src/x.pl src/a.ts", "sed -i .bak '/^x/d' src/a.ts", "sed -i -f /dev/null src/a.ts"])
    expect([command, why(command)]).toEqual([command, undefined])
})
