import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

type Gh = typeof main.deps.gh

/** One PR as GitHub's GraphQL answers it: open, mergeable, one passing check. */
function node(over: Record<string, unknown> = {}) {
  return {
    number: 7, title: 'Fix it', state: 'OPEN', isDraft: false, updatedAt: '2026-12-29T10:00:00Z',
    changedFiles: 2, additions: 10, deletions: 3,
    mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null,
    repository: { nameWithOwner: 'acme/app' }, author: { login: 'octocat' }, headRefName: 'fix', isCrossRepository: false,
    labels: { nodes: [{ name: 'bug', color: 'd73a4a' }] },
    reviewRequests: { nodes: [] }, latestReviews: { nodes: [] },
    ...checks({ SUCCESS: 1 }), ...over
  }
}

function checks(runs: Record<string, number>, contexts: Record<string, number> = {}) {
  const counts = (o: Record<string, number>) => Object.entries(o).map(([state, count]) => ({ state, count }))
  const total = [...Object.values(runs), ...Object.values(contexts)].reduce((a, b) => a + b, 0)
  return { commits: { nodes: [{ commit: { statusCheckRollup: { contexts: {
    totalCount: total, checkRunCountsByState: counts(runs), statusContextCountsByState: counts(contexts)
  } } } }] } }
}

const answer = (nodes: unknown[], issueCount = nodes.length) => JSON.stringify({ data: { search: { issueCount, nodes } } })

const ask = (page: number, query = 'is:open', repos = ['acme/app']) => ({ page, repos, query })

async function list(gh: Gh, input: unknown = ask(0)) {
  main.deps.gh = gh
  const worker = await mountWorker(main, { host: mockHost() })
  try {
    return await worker.request('prs.list', input as ReturnType<typeof ask>)
  } finally {
    await worker.deactivate()
  }
}

const one = async (over: Record<string, unknown>) => (await list(async () => answer([node(over)]))).prs[0]!

test('prs.list answers what a row shows', async () => {
  assert.deepEqual(await list(async () => answer([node()])), {
    pages: 1,
    prs: [{
      repo: 'acme/app', number: 7, title: 'Fix it', author: 'octocat', branch: 'fix', state: 'open', draft: false, updatedAt: '2026-12-29T10:00:00Z',
      files: 2, additions: 10, deletions: 3, labels: [{ name: 'bug', color: 'd73a4a' }],
      reviewers: [], review: 'No reviewers',
      checks: { label: '1 of 1 checks passing', tone: 'success' },
      merge: { label: 'Able to merge', tone: 'success' },
      distance: null
    }]
  })
})

test('prs.list asks for the repositories, the query and the page wanted', async () => {
  const calls: string[][] = []
  const gh: Gh = async (args) => { calls.push(args); return answer([], 60) }
  assert.equal((await list(gh)).pages, 3)
  await list(gh, ask(2, 'author:@me', ['acme/app', 'acme/web']))
  assert.ok(calls[0]!.includes('q=is:pr archived:false (repo:acme/app) is:open sort:created-desc'))
  assert.ok(calls[1]!.includes('q=is:pr archived:false (repo:acme/app OR repo:acme/web) author:@me sort:created-desc'))
  assert.ok(!calls[0]!.some((a) => a.startsWith('after=')))
  assert.ok(calls[1]!.includes(`after=${btoa('cursor:50')}`))
})

test('prs.list stops at the 1000 results GitHub search can reach', async () => {
  assert.equal((await list(async () => answer([], 5000))).pages, 40)
})

test('prs.list refuses a bad page, repository or query without running gh', async () => {
  let ran = false
  for (const input of [null, {}, ask(-1), ask(1.5), ask('1' as never), ask(40), ask(0, 'x'.repeat(1001)), ask(0, 5 as never),
    ask(0, '', []), ask(0, '', 'acme/app' as never), ask(0, '', ['acme']), ask(0, '', ['acme/app") { x']), ask(0, '', ['a/b c/d'])]) {
    await assert.rejects(list(async () => { ran = true; return answer([]) }, input))
  }
  assert.equal(ran, false)
})

test('prs.distance compares each PR with its base, in the order asked, and null is one GitHub cannot compare', async () => {
  const calls: string[][] = []
  main.deps.gh = async (args) => {
    calls.push(args)
    const compared = (compare: unknown) => ({ pullRequest: { baseRef: { compare } } })
    return JSON.stringify({ data: { p1: { pullRequest: { baseRef: null } }, p0: compared({ behindBy: 55, aheadBy: 18 }), p2: null } })
  }
  const worker = await mountWorker(main, { host: mockHost() })
  const pr = (number: unknown, repo = 'acme/app') => ({ repo, number }) as { repo: string; number: number }
  assert.deepEqual(await worker.request('prs.distance', { prs: [pr(7), pr(8), pr(9, 'acme/web')] }), [{ behind: 55, ahead: 18 }, null, null])
  assert.match(calls[0]!.at(-1)!, /p0: repository\(owner: "acme", name: "app"\) { pullRequest\(number: 7\) .*"refs\/pull\/7\/head".* p2: repository\(owner: "acme", name: "web"\) { pullRequest\(number: 9\)/)
  for (const prs of [null, [], [pr('7')], [pr(7), pr(7, 'acme/app") { x')], Array(26).fill(pr(7))]) {
    await assert.rejects(worker.request('prs.distance', { prs } as never))
  }
  assert.equal(calls.length, 1)
  await worker.deactivate()
})

test('prs.list rejects with the reason when gh fails', async () => {
  await assert.rejects(list(async () => { throw new Error('gh auth login') }), /gh auth login/)
})

test('a deleted author and a PR without checks still list', async () => {
  const pr = await one({ author: null, commits: { nodes: [{ commit: { statusCheckRollup: null } }] } })
  assert.equal(pr.author, null)
  assert.deepEqual(pr.checks, { label: 'No checks found', tone: 'neutral' })
})

test('checks: failed beats pending, pending beats passed, skipped counts as passed', async () => {
  const of = async (...a: Parameters<typeof checks>) => (await one(checks(...a))).checks
  assert.deepEqual(await of({ FAILURE: 1, TIMED_OUT: 1, IN_PROGRESS: 1, SUCCESS: 3 }), { label: '2 failing', tone: 'danger' })
  assert.deepEqual(await of({ QUEUED: 1, ACTION_REQUIRED: 1, SUCCESS: 3 }), { label: '2 pending', tone: 'warning' })
  assert.deepEqual(await of({ SKIPPED: 4, SUCCESS: 7, FAILURE: 0 }), { label: '11 of 11 checks passing', tone: 'success' })
  assert.deepEqual(await of({ CANCELLED: 1, SUCCESS: 2 }), { label: 'Cancelled', tone: 'neutral' })
  assert.deepEqual(await of({ NEUTRAL: 2 }), { label: '2 unresolved', tone: 'neutral' })
  assert.deepEqual(await of({}, { ERROR: 1, SUCCESS: 1 }), { label: '1 failing', tone: 'danger' })
  assert.deepEqual(await of({}, { EXPECTED: 1 }), { label: '1 pending', tone: 'warning' })
})

test('merge: the first blocker in the order Tasks uses', async () => {
  const of = async (over: Record<string, unknown>) => (await one(over)).merge.label
  assert.equal(await of({ state: 'MERGED', isDraft: true }), 'Merged')
  assert.equal(await of({ state: 'CLOSED', mergeable: 'CONFLICTING' }), 'Closed')
  assert.equal(await of({ isDraft: true, reviewDecision: 'CHANGES_REQUESTED' }), 'Draft')
  assert.equal(await of({ reviewDecision: 'REVIEW_REQUIRED', mergeable: 'CONFLICTING' }), 'Approval required')
  assert.equal(await of({ reviewDecision: 'CHANGES_REQUESTED' }), 'Changes requested')
  assert.equal(await of({ mergeable: 'CONFLICTING' }), 'Conflicts')
  assert.equal(await of({ mergeStateStatus: 'BEHIND' }), 'Behind')
  assert.equal(await of({ mergeStateStatus: 'BLOCKED' }), 'Blocked')
  assert.equal(await of(checks({ FAILURE: 1 })), 'Checks failed')
  assert.equal(await of(checks({ CANCELLED: 1 })), 'Cancelled')
  assert.equal(await of(checks({ QUEUED: 1 })), 'Checks pending')
  assert.equal(await of({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN', ...checks({}) }), 'Checking')
  assert.equal(await of({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }), 'Checks passed')
})

test('reviewers: requested ones first, each once, teams by name', async () => {
  const pr = await one({
    reviewRequests: { nodes: [{ requestedReviewer: { login: 'ana', avatarUrl: 'a' } }, { requestedReviewer: { name: 'Core', avatarUrl: 't' } }, { requestedReviewer: null }] },
    latestReviews: { nodes: [{ author: { login: 'Ana', avatarUrl: 'a' } }, { author: { login: 'bob', avatarUrl: 'b' } }, { author: null }] }
  })
  assert.deepEqual(pr.reviewers, [{ login: 'ana', avatarUrl: 'a' }, { login: 'Core', avatarUrl: 't' }, { login: 'bob', avatarUrl: 'b' }])
  assert.equal(pr.review, 'ana +2')
})

test('avatars fetches only GitHub avatar images, and leaves out the ones that fail', async () => {
  const asked: string[] = []
  main.deps.avatar = async (url) => {
    asked.push(url)
    if (url.includes('/u/2')) throw new Error('404')
    return 'data:image/png;base64,AA=='
  }
  const worker = await mountWorker(main, { host: mockHost() })
  const good = 'https://avatars.githubusercontent.com/u/1?v=4'
  const got = await worker.request('avatars', { urls: [
    good, 'https://avatars.githubusercontent.com/u/2', 'http://avatars.githubusercontent.com/u/3',
    'https://avatars.githubusercontent.com.evil.test/u/4', 'http://127.0.0.1/', 'nope'
  ] })
  assert.deepEqual(got, { [good]: 'data:image/png;base64,AA==' })
  assert.equal(asked.length, 2)
  await assert.rejects(worker.request('avatars', { urls: 'x' } as never))
  await worker.deactivate()
})

test('deactivate cancels the gh call in flight', async () => {
  let signal: AbortSignal | undefined
  main.deps.gh = (_args, s) => {
    signal = s
    return new Promise((_, reject) => s?.addEventListener('abort', () => reject(new Error('aborted'))))
  }
  const worker = await mountWorker(main, { host: mockHost() })
  const pending = worker.request('prs.list', ask(0)).catch(() => null)
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(signal?.aborted, false)
  await worker.deactivate()
  assert.equal(signal?.aborted, true)
  await pending
})

test('repos.list answers the GitHub projects of Orca, once each', async () => {
  const calls: string[][] = []
  const repo = (canonicalKey: string) => ({ gitRemoteIdentity: { canonicalKey } })
  main.deps.orca = async (args) => {
    calls.push(args)
    return JSON.stringify({ result: { repos: [repo('github.com/acme/web'), repo('github.com/acme/app'), repo('github.com/acme/app'), repo('gitlab.com/acme/x'), { gitRemoteIdentity: null }, {}] } })
  }
  const worker = await mountWorker(main, { host: mockHost() })
  assert.deepEqual(await worker.request('repos.list'), ['acme/app', 'acme/web'])
  assert.deepEqual(calls, [['repo', 'list', '--json']])
  await worker.deactivate()
})

test('the branch of a fork is not taken for one of the repository', async () => {
  assert.equal((await one({ isCrossRepository: true })).branch, null)
})

test('worktree: the one linked to the PR, else the one on its branch, in its repository and still on disk', async () => {
  const tree = (id: string, over: object = {}) => ({ id, projectId: 'github:Acme/app', branch: 'refs/heads/other', linkedPR: null, isArchived: false, ...over })
  const branch = 'refs/heads/fix'
  const others = [tree('repo', { projectId: 'github:acme/web', branch, linkedPR: 7 }), tree('gone', { branch, prunable: true }), tree('archived', { branch, isArchived: true }), { id: 'folder' }]
  let trees: object[] = []
  const calls: string[][] = []
  main.deps.orca = async (args) => { calls.push(args); return JSON.stringify({ result: { worktrees: trees } }) }
  const worker = await mountWorker(main, { host: mockHost() })
  const pr = { repo: 'acme/app', number: 7, branch: 'fix' }
  /** What it opens; null when the menu does not offer it. */
  const opened = async (found: object[], input: { repo: string; number: number; branch: string | null } = pr) => {
    trees = [...others, ...found]
    if (!(await worker.request('worktree.has', input))) {
      await assert.rejects(worker.request('worktree.open', input), /no worktree/)
      return null
    }
    await worker.request('worktree.open', input)
    return calls.at(-1)
  }
  assert.deepEqual(await opened([tree('a', { branch }), tree('b', { linkedPR: 7 })]), ['worktree', 'activate', '--worktree', 'id:b'])
  assert.deepEqual(await opened([tree('a', { branch })]), ['worktree', 'activate', '--worktree', 'id:a'])
  assert.equal(await opened([tree('a', { branch })], { ...pr, branch: null }), null)
  assert.equal(await opened([tree('a')]), null)
  await assert.rejects(worker.request('worktree.has', { ...pr, repo: 'acme' }))
  await worker.deactivate()
})

test('filters.options joins the people and labels of the repositories, and refuses bad ones', async () => {
  const calls: string[][] = []
  main.deps.gh = async (args) => {
    calls.push(args)
    return JSON.stringify({ data: {
      r0: { assignableUsers: { nodes: [{ login: 'bob' }, { login: 'ana' }] }, labels: { nodes: [{ name: 'bug' }] } },
      r1: { assignableUsers: { nodes: [{ login: 'ana' }] }, labels: null }
    } })
  }
  const worker = await mountWorker(main, { host: mockHost() })
  assert.deepEqual(await worker.request('filters.options', { repos: ['acme/app', 'acme/web'] }), { users: ['ana', 'bob'], labels: ['bug'] })
  assert.match(calls[0]!.join(' '), /r1: repository\(owner: "acme", name: "web"\)/)
  await assert.rejects(worker.request('filters.options', { repos: ['acme/app") { x'] }))
  assert.equal(calls.length, 1)
  await worker.deactivate()
})
