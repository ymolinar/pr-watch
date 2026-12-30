import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { Action } from './protocol'
import * as main from './worker'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const pr = { repo: 'acme/app', number: 7 }

type Over = Record<string, unknown>
const answer = (over: Over = {}, repo: Over = {}) => JSON.stringify({ data: { repository: {
  viewerPermission: 'WRITE', mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: true, viewerDefaultMergeMethod: 'REBASE', deleteBranchOnMerge: true,
  labels: { totalCount: 2, nodes: [{ id: 'L_bug', name: 'bug' }, { id: 'L_new', name: 'new' }] },
  assignableUsers: { totalCount: 150, nodes: [{ login: 'ana' }, { login: 'bob' }, { login: 'eva' }] },
  pullRequest: {
    id: 'PR_1', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', isMergeQueueEnabled: false,
    viewerDidAuthor: false, viewerCanClose: true, viewerCanLabel: true, headRefOid: A, headRefName: 'fix', baseRefName: 'main', author: { login: 'ana' },
    labels: { nodes: [{ id: 'L_bug', name: 'bug' }] },
    reviewRequests: { nodes: [{ requestedReviewer: { login: 'bob' } }, { requestedReviewer: {} }] }, ...over
  }, ...repo
} } })

/** `writes` gets the arguments of each request that is not the read. */
async function acting({ over, repo, write = async () => '{}' }: { over?: Over; repo?: Over; write?: (n: number) => Promise<string> },
  work: (worker: Awaited<ReturnType<typeof mountWorker>>, writes: string[][]) => Promise<void>) {
  const writes: string[][] = []
  main.deps.gh = async (args) => {
    if (args.some((a) => a.startsWith('query=query'))) return answer(over, repo)
    writes.push(args)
    return write(writes.length)
  }
  const worker = await mountWorker(main, { host: mockHost() })
  try {
    await work(worker, writes)
  } finally {
    await worker.deactivate()
  }
}

test('action.check answers what can be done and chosen, and writes nothing', () => acting({}, async (worker, writes) => {
  assert.deepEqual(await worker.request('action.check', pr), {
    blocked: { approve: null, merge: null, close: null, reviewers: null, labels: null },
    head: A, branch: 'fix', base: 'main', methods: ['rebase', 'squash'], unstable: false, deletesBranch: true,
    labels: [{ name: 'bug', on: true }, { name: 'new', on: false }], moreLabels: false,
    // Not the author, who cannot review it.
    reviewers: [{ login: 'bob', on: true }, { login: 'eva', on: false }], moreReviewers: true
  })
  assert.equal(writes.length, 0)
}))

const REST = (method: string, path: string, ...fields: string[]) => ['api', '--method', method, `repos/acme/app/${path}`, ...fields.flatMap((f) => ['-f', f])]
const SENT: [string, Action, string[][]][] = [
  ['comment sends the text as it is, even one like a file of gh', { kind: 'comment', body: '@a.txt\n' }, [REST('POST', 'issues/7/comments', 'body=@a.txt\n')]],
  ['approve is about the commit seen', { kind: 'approve', body: 'ok', head: A }, [REST('POST', 'pulls/7/reviews', 'event=APPROVE', `commit_id=${A}`, 'body=ok')]],
  ['approve without words sends none', { kind: 'approve', body: ' ', head: A }, [REST('POST', 'pulls/7/reviews', 'event=APPROVE', `commit_id=${A}`)]],
  ['merge is tied to the commit seen', { kind: 'merge', method: 'squash', head: A }, [REST('PUT', 'pulls/7/merge', 'merge_method=squash', `sha=${A}`)]],
  ['close', { kind: 'close' }, [REST('PATCH', 'pulls/7', 'state=closed')]],
  ['reviewers are asked and removed, the others untouched', { kind: 'reviewers', add: ['eva'], remove: ['bob'] },
    [REST('POST', 'pulls/7/requested_reviewers', 'reviewers[]=eva'), REST('DELETE', 'pulls/7/requested_reviewers', 'reviewers[]=bob')]]
]
for (const [what, action, sent] of SENT) {
  test(`action.run: ${what}`, () => acting({}, async (worker, writes) => {
    await worker.request('action.run', { ...pr, action })
    assert.deepEqual(writes, sent)
  }))
}

test('action.run: labels are added and removed by id, the others untouched', () => acting({}, async (worker, writes) => {
  await worker.request('action.run', { ...pr, action: { kind: 'labels', add: ['new'], remove: ['bug'] } })
  await worker.request('action.run', { ...pr, action: { kind: 'labels', add: ['new'], remove: [] } })
  assert.deepEqual(writes.map((args) => args.slice(4)), [['-f', 'id=PR_1', '-f', 'add[]=L_new', '-f', 'remove[]=L_bug'], ['-f', 'id=PR_1', '-f', 'add[]=L_new']])
  assert.match(writes[0]![3]!, /^query=mutation\(\$id: ID!, \$add: \[ID!\]!, \$remove: \[ID!\]!\) \{ addLabelsToLabelable.*removeLabelsFromLabelable/)
  assert.ok(!writes[1]![3]!.includes('remove'))
}))

const approve: Action = { kind: 'approve', body: '', head: A }
const merge: Action = { kind: 'merge', method: 'squash', head: A }
const REFUSED: [string, Action, { over?: Over; repo?: Over }, RegExp][] = [
  ['approve your own PR', approve, { over: { viewerDidAuthor: true } }, /your own/],
  ['approve a closed PR', approve, { over: { state: 'CLOSED' } }, /not open/],
  ['approve another commit', { ...approve, head: B }, {}, /changed since/],
  ['merge another commit', { ...merge, head: B }, {}, /changed since/],
  ['merge without permission', merge, { repo: { viewerPermission: 'TRIAGE' } }, /no permission/],
  ['merge a merged PR', merge, { over: { state: 'MERGED' } }, /not open/],
  ['merge a draft', merge, { over: { isDraft: true } }, /draft/],
  ['merge past a merge queue', merge, { over: { isMergeQueueEnabled: true } }, /merge queue/],
  ['merge with conflicts', merge, { over: { mergeable: 'CONFLICTING' } }, /conflicts with main/],
  ['merge a branch that is behind', merge, { over: { mergeStateStatus: 'BEHIND' } }, /behind main/],
  ['merge over the rules, even as administrator', merge, { over: { mergeStateStatus: 'BLOCKED' }, repo: { viewerPermission: 'ADMIN' } }, /rules of main/],
  ['merge while GitHub does not know', merge, { over: { mergeStateStatus: 'UNKNOWN' } }, /still working out/],
  ['merge in a way the repository does not allow', { ...merge, method: 'merge' }, {}, /does not allow that way/],
  ['close without permission', { kind: 'close' }, { over: { viewerCanClose: false } }, /does not let you close/],
  ['label without permission', { kind: 'labels', add: ['new'], remove: [] }, { over: { viewerCanLabel: false } }, /does not let you change the labels/],
  ['add a label that is gone', { kind: 'labels', add: ['gone'], remove: [] }, {}, /gone is not available/],
  ['ask for reviews without permission', { kind: 'reviewers', add: ['eva'], remove: [] }, { repo: { viewerPermission: 'READ' } }, /no permission/],
  ['ask the author to review', { kind: 'reviewers', add: ['ana'], remove: [] }, {}, /ana is not available/]
]
for (const [what, action, setup, reason] of REFUSED) {
  test(`action.run does not ${what}`, () => acting(setup, async (worker, writes) => {
    await assert.rejects(worker.request('action.run', { ...pr, action }), reason)
    assert.equal(writes.length, 0)
  }))
}

test('checks that did not pass, when not required, warn but do not block', () => acting({ over: { mergeStateStatus: 'UNSTABLE' } }, async (worker) => {
  const { blocked, unstable } = await worker.request('action.check', pr)
  assert.deepEqual([blocked.merge, unstable], [null, true])
}))

test('action.run refuses what is not an action without running gh', () => acting({}, async (worker) => {
  let ran = false
  main.deps.gh = async () => { ran = true; return '{}' }
  const bad = [undefined, null, {}, { kind: 'delete' }, { kind: 'comment', body: ' ' }, { kind: 'comment', body: 'x'.repeat(60001) }, { kind: 'approve', body: '', head: 'main' },
    { kind: 'merge', method: 'force', head: A }, { kind: 'merge', method: 'squash' }, { kind: 'labels', add: [], remove: [] }, { kind: 'labels', add: 'bug', remove: [] }, { kind: 'reviewers', add: [1], remove: [] }]
  for (const action of bad) await assert.rejects(worker.request('action.run', { ...pr, action } as never))
  await assert.rejects(worker.request('action.run', { repo: 'acme', number: 7, action: { kind: 'close' } }))
  assert.equal(ran, false)
}))

test('an error is not retried, and says when it may have been done', async () => {
  const failing = (text: string) => async () => { throw new Error(text) }
  await acting({ write: failing('gh: Locked (HTTP 403)') }, async (worker, writes) => {
    await assert.rejects(worker.request('action.run', { ...pr, action: { kind: 'comment', body: 'a' } }), /^Error: gh: Locked \(HTTP 403\)$/)
    assert.equal(writes.length, 1)
  })
  await acting({ write: failing('gh did not answer in 30 s') }, async (worker, writes) => {
    await assert.rejects(worker.request('action.run', { ...pr, action: merge }), /may have been done all the same/)
    assert.equal(writes.length, 1)
  })
  await acting({ write: async (n) => { if (n === 2) throw new Error('gh: Oops (HTTP 422)'); return '{}' } }, async (worker) => {
    await assert.rejects(worker.request('action.run', { ...pr, action: { kind: 'reviewers', add: ['eva'], remove: ['bob'] } }), /were asked, but the others were not removed.*Oops/)
  })
})

test('one action at a time on each PR', () => {
  let finish = () => {}
  const write = (n: number) => (n === 1 ? new Promise<string>((resolve) => { finish = () => resolve('{}') }) : Promise.resolve('{}'))
  return acting({ write }, async (worker, writes) => {
    const action: Action = { kind: 'close' }
    const first = worker.request('action.run', { ...pr, action })
    while (!writes.length) await new Promise((resolve) => setImmediate(resolve))
    await assert.rejects(worker.request('action.run', { repo: 'Acme/app', number: 7, action }), /under way/)
    await worker.request('action.run', { ...pr, number: 8, action })
    finish()
    await first
    await worker.request('action.run', { ...pr, action })
    assert.equal(writes.length, 3)
  })
})
