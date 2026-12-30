import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

type Gh = typeof main.deps.gh
const nodes = (...list: unknown[]) => ({ totalCount: list.length, nodes: list })
const said = (login: string | null, createdAt: string, bodyHTML = `<p>${login}</p>`) =>
  ({ author: login && { login, avatarUrl: `https://avatars.githubusercontent.com/${login}` }, createdAt, bodyHTML })
const thread = (over: Record<string, unknown>, ...comments: unknown[]) => ({
  path: 'a.py', line: 5, isResolved: false, isOutdated: false, code: nodes({ diffHunk: '@@ -1,9 +1,9 @@\n a\n b\n c\n-d\n+e' }), comments: nodes(...comments), ...over
})
const run = (name: string, status: string, conclusion: string | null) => ({
  name, status, conclusion, detailsUrl: `https://ci.test/${name}`, startedAt: '2026-12-29T10:00:00Z',
  completedAt: conclusion && '2026-12-29T10:01:05Z', checkSuite: { workflowRun: { workflow: { name: 'CI' } } }
})

const answer = (over: Record<string, unknown> = {}) => JSON.stringify({ data: { repository: { pullRequest: {
  number: 7, title: 'Fix it', state: 'OPEN', isDraft: false, updatedAt: '2026-12-29T10:00:00Z', changedFiles: 2, additions: 10, deletions: 3,
  mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null, repository: { nameWithOwner: 'acme/app' }, labels: null,
  reviewRequests: null, latestReviews: null, commits: { nodes: [] },
  ...said('ana', '2026-12-01T00:00:00Z', '<p>why</p>'), baseRefName: 'main', headRefName: 'fix', headRefOid: 'abc', isCrossRepository: false, headRepositoryOwner: { login: 'acme' },
  comments: nodes(), reviews: nodes(), reviewThreads: nodes(), runs: { nodes: [] }, ...over
} } } })

async function ask(name: 'prs.detail' | 'prs.files', input: unknown, gh: Gh): Promise<any> {
  main.deps.gh = gh
  const worker = await mountWorker(main, { host: mockHost() })
  try {
    return await worker.request(name, input as never)
  } finally {
    await worker.deactivate()
  }
}
const detail = (over: Record<string, unknown> = {}) => ask('prs.detail', { repo: 'acme/app', number: 7 }, async () => answer(over))

test('prs.detail asks for that PR and answers its header', async () => {
  let args: string[] = []
  const got = await ask('prs.detail', { repo: 'acme/app', number: 7 }, async (a) => { args = a; return answer() })
  assert.deepEqual(args.slice(4), ['-f', 'owner=acme', '-f', 'name=app', '-F', 'number=7'])
  assert.equal(got.pr.title, 'Fix it')
  assert.deepEqual([got.base, got.head, got.commit, got.description.html, got.hidden, got.checks.length], ['main', 'fix', 'abc', '<p>why</p>', 0, 0])
  assert.equal((await detail({ isCrossRepository: true, headRepositoryOwner: { login: 'bob' } })).head, 'bob:fix')
})

test('conversation: in order, without empty or unsent reviews', async () => {
  const review = (state: string, at: string | null, body = '') => ({ ...said('rev', at ?? '2026-12-01T00:00:00Z', body), state, submittedAt: at })
  const { conversation, hidden } = await detail({
    comments: nodes(said(null, '2026-12-05T00:00:00Z')),
    reviews: nodes(review('COMMENTED', '2026-12-02T00:00:00Z'), review('PENDING', null, 'draft'), review('APPROVED', '2026-12-06T00:00:00Z')),
    reviewThreads: nodes(thread({ isResolved: true }, said('bob', '2026-12-03T00:00:00Z'), said('ana', '2026-12-07T00:00:00Z')), thread({}))
  })
  assert.deepEqual(conversation.map((e: any) => [e.kind, e.author]), [['thread', 'bob'], ['comment', null], ['review', 'rev']])
  assert.equal(conversation[0].replies[0].author, 'ana')
  assert.equal(conversation[0].hunk, ' b\n c\n-d\n+e')
  assert.equal(conversation[2].state, 'approved')
  assert.equal(hidden, 0)
})

test('conversation: what does not fit in an answer is counted, the oldest first', async () => {
  const big = (at: string) => said('ana', at, 'ñ'.repeat(200 * 1024))
  const got = await detail({ comments: { ...nodes(big('2026-12-02T00:00:00Z'), big('2026-12-03T00:00:00Z'), big('2026-12-04T00:00:00Z')), totalCount: 10 } })
  assert.deepEqual(got.conversation.map((e: any) => e.at), ['2026-12-03T00:00:00Z', '2026-12-04T00:00:00Z'])
  assert.equal(got.hidden, 8)
  assert.ok(new TextEncoder().encode(JSON.stringify(got)).length < 1024 * 1024)
})

test('checks: failures first, with their state in words and what they took', async () => {
  const contexts = { totalCount: 104, nodes: [run('ok', 'COMPLETED', 'SUCCESS'), run('now', 'IN_PROGRESS', null), run('late', 'COMPLETED', 'TIMED_OUT'), { context: 'legacy', state: 'ERROR', targetUrl: null }] }
  const got = await detail({ runs: { nodes: [{ commit: { statusCheckRollup: { contexts } } }] } })
  assert.deepEqual(got.checks.map((c: any) => [c.name, c.label, c.tone, c.seconds]), [
    ['late', 'Timed out', 'danger', 65], ['legacy', 'Error', 'danger', null], ['now', 'In progress', 'warning', null], ['ok', 'Success', 'success', 65]
  ])
  assert.equal(got.hiddenChecks, 100)
})

test('prs.files: pages, renames, and a diff too large left out alone', async () => {
  const file = (filename: string, patch?: string) => ({ filename, status: 'modified', additions: 1, deletions: 0, ...(patch && { patch }) })
  let args: string[] = []
  const got = await ask('prs.files', { repo: 'acme/app', number: 7, page: 1 }, async (a) => {
    args = a
    return JSON.stringify([file('big', 'x'.repeat(1024 * 1024)), file('small', '+a'), file('logo.png'), { ...file('new'), previous_filename: 'old' }])
  })
  assert.equal(args.at(-1), 'repos/acme/app/pulls/7/files?per_page=50&page=2')
  assert.deepEqual(got.files.map((f: any) => [f.path, f.oldPath, f.patch]), [['big', null, null], ['small', null, '+a'], ['logo.png', null, null], ['new', 'old', null]])
  assert.equal(got.more, false)
  const full = await ask('prs.files', { repo: 'acme/app', number: 7, page: 0 }, async () => JSON.stringify(Array.from({ length: 50 }, () => file('f'))))
  assert.equal(full.more, true)
})

test('prs.detail and prs.files refuse a bad PR without running gh', async () => {
  let ran = false
  const gh: Gh = async () => { ran = true; return '[]' }
  for (const input of [null, {}, { repo: 'acme', number: 7 }, { repo: 'acme/..', number: 7 }, { repo: 'acme/app', number: 0 }, { repo: 'acme/app', number: '7' }, { repo: 'acme/app', number: 1.5 }]) {
    await assert.rejects(ask('prs.detail', input, gh))
    await assert.rejects(ask('prs.files', input && { ...input, page: 0 }, gh))
  }
  for (const page of [-1, 60, 0.5, undefined]) await assert.rejects(ask('prs.files', { repo: 'acme/app', number: 7, page }, gh))
  assert.equal(ran, false)
})
