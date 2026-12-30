import { mock } from 'node:test'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const OLD = 'c'.repeat(40)
const pr = { repo: 'acme/app', number: 7 }

type Over = Record<string, unknown>
const answer = ({ viewerPermission = 'WRITE', ...over }: Over = {}) => JSON.stringify({ data: { repository: { viewerPermission, defaultBranchRef: { name: 'main' }, pullRequest: {
  id: 'PR_1', state: 'OPEN', viewerDidAuthor: true, isCrossRepository: false, mergeable: 'MERGEABLE',
  headRefName: 'fix', headRefOid: A, headRef: { id: 'REF_1' }, baseRefName: 'main', baseRef: { compare: { behindBy: 3 } }, ...over
} } } })

type Setup = {
  /** What GitHub says of the PR each time it is read; the last one repeats. */
  reads?: (Over | Error)[]
  mutate?: () => Promise<string>
  /** Local branches: ref, upstream, commit, worktree. */
  refs?: string[][]
  dirty?: string
  ahead?: () => string
  saved?: { repo: string; number: number; commit: string; at: string }[]
}

async function rebasing({ reads = [{}, { headRefOid: B }], mutate = async () => '{}', refs = [], dirty = '', ahead = () => '0', saved = [] }: Setup, work: (t: {
  worker: Awaited<ReturnType<typeof mountWorker>>
  /** The arguments of each request to change the branch. */
  writes: string[][]
  git: string[][]
}) => Promise<void>) {
  const writes: string[][] = []
  const git: string[][] = []
  let read = 0
  main.deps.gh = async (args) => {
    if (args.some((a) => a.startsWith('query=mutation'))) { writes.push(args); return mutate() }
    const next = reads[Math.min(read++, reads.length - 1)]!
    if (next instanceof Error) throw next
    return answer(next)
  }
  main.deps.orca = async () => JSON.stringify({ result: { repos: [
    { path: '/src/app', gitRemoteIdentity: { canonicalKey: 'github.com/Acme/app', remoteName: 'origin' } },
    { path: '/src/other', gitRemoteIdentity: { canonicalKey: 'github.com/acme/other', remoteName: 'origin' } },
    { path: '/src/folder' }
  ] } })
  main.deps.git = async (args) => {
    git.push(args)
    if (args.includes('for-each-ref')) return refs.map((ref) => ref.join('\0') + '\n').join('')
    return args.includes('status') ? dirty : ahead()
  }
  const worker = await mountWorker(main, { host: mockHost({ storage: { rebases: saved } }) })
  try {
    await work({ worker, writes, git })
  } finally {
    await worker.deactivate()
  }
}

const FIX = ['refs/heads/fix', 'refs/remotes/origin/fix', A, '/wt/fix']

test('rebase.check answers what the person confirms, and writes nothing', () => rebasing({}, async ({ worker, writes }) => {
  assert.deepEqual(await worker.request('rebase.check', pr), { blocked: null, branch: 'fix', base: 'main', head: A, behind: 3, previous: null })
  assert.equal(writes.length, 0)
}))

const BLOCKS: [string, Over, RegExp][] = [
  ['of someone else', { viewerDidAuthor: false }, /your own/],
  ['merged', { state: 'MERGED' }, /not open/],
  ['from a fork', { isCrossRepository: true }, /fork/],
  ['whose branch was deleted', { headRef: null }, /no longer exists/],
  ['whose branch is the main one', { headRefName: 'main' }, /main one/],
  ['with conflicts', { mergeable: 'CONFLICTING' }, /conflicts with main/],
  ['that is up to date', { baseRef: { compare: { behindBy: 0 } } }, /up to date/],
  ['GitHub cannot compare', { baseRef: null }, /did not say/],
  ['whose conflicts are not known yet', { mergeable: 'UNKNOWN' }, /still working out/],
  ['of a repository where the person cannot write', { viewerPermission: 'READ' }, /no permission/]
]
for (const [what, over, reason] of BLOCKS) {
  test(`a PR ${what} is not rebased`, () => rebasing({ reads: [over] }, async ({ worker, writes }) => {
    assert.match((await worker.request('rebase.check', pr)).blocked!, reason)
    await assert.rejects(worker.request('rebase.run', { ...pr, head: A }), reason)
    assert.equal(writes.length, 0)
  }))
}

const LOCAL: [string, Setup, RegExp][] = [
  ['uncommitted changes', { refs: [FIX], dirty: ' M a.ts\n' }, /uncommitted changes in \/wt\/fix/],
  ['commits not pushed', { refs: [['refs/heads/fix', '', B, '/wt/fix']], ahead: () => '2\n' }, /not pushed in \/wt\/fix: 2/],
  ['commits not pushed in a branch of another name', { refs: [['refs/heads/mine', 'refs/remotes/origin/fix', B, '']], ahead: () => '1\n' }, /not pushed in \/src\/app: 1/],
  ['a clone that lacks the last commit', { refs: [['refs/heads/fix', '', B, '']], ahead: () => { throw new Error('bad range') } }, /git fetch/]
]
for (const [what, setup, reason] of LOCAL) {
  test(`${what} block the rebase`, () => rebasing({ reads: [{}], ...setup }, async ({ worker, writes }) => {
    assert.match((await worker.request('rebase.check', pr)).blocked!, reason)
    await assert.rejects(worker.request('rebase.run', { ...pr, head: A }), reason)
    assert.equal(writes.length, 0)
  }))
}

test('other branches and other repositories are not looked at', () => rebasing({ refs: [['refs/heads/other', '', B, '/wt/other']], dirty: ' M a' }, async ({ worker, git }) => {
  assert.equal((await worker.request('rebase.check', pr)).blocked, null)
  assert.deepEqual(git.map((args) => args[1]), ['/src/app'])
}))

test('rebase.run asks GitHub once, with the commit seen, and tells how to update each local branch', () => rebasing({
  refs: [["refs/heads/it's", 'refs/remotes/origin/fix', A, "/wt/it's"], ['refs/heads/fix', '', A, '']]
}, async ({ worker, writes }) => {
  assert.deepEqual(await worker.request('rebase.run', { ...pr, head: A }), { before: A, after: B, note: null, update: [
    `git -C '/wt/it'\\''s' fetch 'origin' && git -C '/wt/it'\\''s' reset --keep 'origin/fix'`,
    `git -C '/src/app' fetch 'origin' '+fix:fix'`
  ] })
  assert.equal(writes.length, 1)
  assert.ok(writes[0]!.includes('id=PR_1') && writes[0]!.includes(`head=${A}`))
  assert.match(writes[0]!.find((a) => a.startsWith('query='))!, /expectedHeadOid: \$head, updateMethod: REBASE/)
}))

test('rebase.run refuses when the branch is no longer at the commit seen, and a commit that is not one', () => rebasing({}, async ({ worker, writes }) => {
  await assert.rejects(worker.request('rebase.run', { ...pr, head: B }), /changed since/)
  for (const head of [undefined, 'main', A.toUpperCase(), `${A}\n`]) await assert.rejects(worker.request('rebase.run', { ...pr, head } as never))
  await assert.rejects(worker.request('rebase.run', { repo: 'acme', number: 7, head: A }))
  assert.equal(writes.length, 0)
}))

test('the commit before is saved before asking, and shown afterwards', () => {
  let atWrite: unknown
  let host: { data(): { storage: Record<string, unknown> } }
  const earlier = { ...pr, commit: OLD, at: '2026-12-01T00:00:00Z' }
  return rebasing({ saved: [earlier], mutate: async () => { atWrite = host.data().storage.rebases; return '{}' } }, async ({ worker }) => {
    host = worker.host
    await worker.request('rebase.run', { ...pr, head: A })
    assert.deepEqual((atWrite as { commit: string }[]).map((s) => s.commit), [A, OLD])
    assert.equal((await worker.request('rebase.check', pr)).previous!.commit, A)
  })
})

test('an error is not retried: it says whether the branch changed', async () => {
  const mutate = async () => { throw new Error('merge conflict') }
  await rebasing({ reads: [{}], mutate }, async ({ worker, writes }) => {
    await assert.rejects(worker.request('rebase.run', { ...pr, head: A }), /merge conflict The branch has not changed so far/)
    assert.equal(writes.length, 1)
  })
  await rebasing({ reads: [{}, new Error('no network')], mutate }, async ({ worker }) => {
    await assert.rejects(worker.request('rebase.run', { ...pr, head: A }), /look at it in GitHub before trying again/)
  })
  await rebasing({ mutate }, async ({ worker }) => {
    const done = await worker.request('rebase.run', { ...pr, head: A })
    assert.equal(done.after, B)
    assert.match(done.note!, /did change.*merge conflict/)
  })
})

test('only one rebase at a time', () => {
  let finish = () => {}
  const mutate = () => new Promise<string>((resolve) => { finish = () => resolve('{}') })
  return rebasing({ mutate }, async ({ worker, writes }) => {
    const first = worker.request('rebase.run', { ...pr, head: A })
    await assert.rejects(worker.request('rebase.run', { ...pr, head: A }), /Another rebase/)
    while (!writes.length) await new Promise((resolve) => setImmediate(resolve))
    finish()
    assert.equal((await first).after, B)
  })
})

/** Moves the clock while `work` waits on it. */
async function ticking<T>(work: Promise<T>): Promise<T> {
  let over = false
  const end = () => { over = true }
  work.then(end, end)
  while (!over) {
    for (let i = 0; i < 50; i++) await Promise.resolve()
    mock.timers.tick(1000)
  }
  return work
}

test('it waits for GitHub to show the new commit, and says so when it does not', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-29T10:00:00Z') })
  try {
    await rebasing({ reads: [{}, {}, new Error('no network'), { headRefOid: B }] }, async ({ worker }) => {
      assert.equal((await ticking(worker.request('rebase.run', { ...pr, head: A }))).after, B)
    })
    await rebasing({ reads: [{}] }, async ({ worker, writes }) => {
      const done = await ticking(worker.request('rebase.run', { ...pr, head: A }))
      assert.equal(done.after, null)
      assert.match(done.note!, /not visible yet/)
      assert.equal(writes.length, 1)
    })
  } finally {
    mock.timers.reset()
  }
})
