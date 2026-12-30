import { mock } from 'node:test'
import { assert, hostError, mockHost, mountWorker, test, type MockHostOptions } from 'orca/testing'
import * as main from './worker'

const answer = (over: Record<string, unknown> = {}) => JSON.stringify({ data: { viewer: { login: 'me' }, repository: { pullRequest: {
  number: 7, title: 'Fix it', state: 'OPEN', isDraft: false, updatedAt: '2026-12-29T10:00:00Z', changedFiles: 2, additions: 10, deletions: 3,
  mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null, repository: { nameWithOwner: 'acme/app' }, author: null,
  labels: null, reviewRequests: null, latestReviews: null, commits: { nodes: [] }, headRefOid: 'aaa',
  baseRef: { compare: { behindBy: 0, aheadBy: 2 } }, comments: { nodes: [] }, reviews: { nodes: [] }, suites: { nodes: [] }, ...over
} } } })
const failing = { commits: { nodes: [{ commit: { statusCheckRollup: { contexts: {
  totalCount: 1, checkRunCountsByState: [{ state: 'FAILURE', count: 1 }], statusContextCountsByState: []
} } } }] } }

type Call = { number: number; signal: AbortSignal; ok: (out?: string) => Promise<void>; bad: () => Promise<void> }

const flush = async () => { for (let i = 0; i < 50; i++) await Promise.resolve() }

/** A worker whose clock and `gh` answers the test moves by hand. */
async function watching(work: (t: {
  worker: Awaited<ReturnType<typeof mountWorker>>
  calls: Call[]
  pass: (seconds: number) => Promise<void>
  item: () => { text: string; tone: string; tooltip: string }
  notices: () => { title: string; body: string }[]
}) => Promise<void>, options: MockHostOptions = {}) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-29T10:00:00Z') })
  const calls: Call[] = []
  main.deps.gh = (args, signal) => new Promise((resolve, reject) => {
    // Unlike execFile it ignores the abort, so that an answer can come late.
    calls.push({
      number: Number(args.at(-1)!.split('=')[1]), signal: signal!,
      ok: (out = answer()) => { resolve(out); return flush() },
      bad: () => { reject(new Error('no network')); return flush() }
    })
  })
  // As when it is not installed: Orca shows the notification. A test may change it.
  main.deps.notifier = async () => { throw new Error('ENOENT') }
  const host = mockHost(options)
  const worker = await mountWorker(main, { host })
  try {
    await flush()
    await work({
      worker, calls,
      pass: (seconds) => { mock.timers.tick(seconds * 1000); return flush() },
      item: () => host.callsOf('statusBar.update').at(-1) as never,
      notices: () => host.callsOf('notifications.show') as never
    })
  } finally {
    await worker.deactivate()
    mock.timers.reset()
  }
}
const pr = (number = 7) => ({ repo: 'acme/app', number })
const saved = (...numbers: number[]) => ({ storage: { watches: numbers.map((n) => ({ ...pr(n), seconds: null })) } })

test('start checks at once, then every general interval, and is saved', () => watching(async ({ worker, calls, pass }) => {
  await worker.request('watch.start', pr())
  await worker.request('watch.start', pr())
  assert.equal(calls.length, 1)
  assert.deepEqual(worker.host.data().storage.watches, [{ ...pr(), seconds: null, seen: null }])
  await calls[0]!.ok()
  const checked = worker.posts.find((p) => p.event === 'watch.checked')!.payload as { title: string; distance: unknown }
  assert.equal(checked.title, 'Fix it')
  assert.deepEqual(checked.distance, { behind: 0, ahead: 2 })
  await pass(119)
  assert.equal(calls.length, 1)
  await pass(1)
  assert.equal(calls.length, 2)
}))

test('a PR is not checked again while its check is open', () => watching(async ({ worker, calls, pass }) => {
  await worker.request('watch.start', pr())
  await pass(1000)
  assert.equal(calls.length, 1)
}))

test('what was watched goes on after a restart; saved nonsense is left out', () => watching(async ({ worker, calls }) => {
  assert.deepEqual(calls.map((c) => c.number), [7])
  assert.deepEqual((await worker.request('watch.list')).watches, [{ ...pr(), seconds: 30, checkedAt: null, next: null, error: null }])
}, { storage: { watches: [{ ...pr(), seconds: 30 }, { repo: 'a/b") {', number: 1 }, null, 5] } }))

test('stop cancels the check, drops a late answer and is saved', () => watching(async ({ worker, calls, pass }) => {
  await worker.request('watch.stop', pr())
  assert.equal(calls[0]!.signal.aborted, true)
  await calls[0]!.ok()
  await pass(5000)
  assert.equal(calls.length, 1)
  assert.ok(!worker.posts.some((p) => p.event === 'watch.checked'))
  assert.deepEqual(worker.host.data().storage.watches, [])
}, saved(7)))

test('its own interval applies without a restart, and null goes back to the general one', () => watching(async ({ worker, calls, pass }) => {
  await calls[0]!.ok()
  await worker.request('watch.interval', { ...pr(), seconds: 15 })
  await pass(15)
  assert.equal(calls.length, 2)
  assert.equal((worker.host.data().storage.watches as { seconds: number }[])[0]!.seconds, 15)
  await calls[1]!.ok()
  await worker.request('watch.interval', { ...pr(), seconds: null })
  await pass(119)
  assert.equal(calls.length, 2)
  await pass(1)
  assert.equal(calls.length, 3)
}, saved(7)))

test('intervals out of 15 to 3600, and bad PRs, are refused', () => watching(async ({ worker }) => {
  for (const seconds of [14, 3601, 20.5, '60', undefined]) {
    await assert.rejects(worker.request('watch.interval', { ...pr(), seconds } as never), /15 to 3600/)
  }
  await assert.rejects(worker.request('watch.interval', { ...pr(8), seconds: 60 }), /not being watched/)
  await assert.rejects(worker.request('watch.start', { repo: 'acme', number: 7 }))
  await assert.rejects(worker.request('watch.start', { repo: 'acme/app', number: 0 }))
  assert.equal((await worker.request('watch.list')).watches[0]!.seconds, null)
}, saved(7)))

test('the general interval comes from the settings; one out of range is ignored', async () => {
  const general = async (interval: number) => {
    let seconds = 0
    await watching(async ({ worker }) => { seconds = (await worker.request('watch.list')).seconds }, { settings: { interval } })
    return seconds
  }
  assert.equal(await general(60), 60)
  assert.equal(await general(1), 120)
})

test('a failure keeps what was known, shows, and waits longer each time', () => watching(async ({ worker, calls, pass, item }) => {
  await calls[0]!.ok()
  await pass(120)
  await calls[1]!.bad()
  const [watched] = (await worker.request('watch.list')).watches
  assert.equal(watched!.error, 'no network')
  assert.equal(item().text, '1 PR · 1 unread')
  assert.equal(item().tone, 'warning')
  await pass(239)
  assert.equal(calls.length, 2)
  await pass(1)
  await calls[2]!.bad()
  await pass(479)
  assert.equal(calls.length, 3)
  await pass(1)
  await calls[3]!.ok()
  assert.equal((await worker.request('watch.list')).watches[0]!.error, null)
  await pass(120)
  assert.equal(calls.length, 5)
}, saved(7)))

test('a merged or closed PR stops being watched, for good', async () => {
  for (const state of ['MERGED', 'CLOSED']) {
    await watching(async ({ worker, calls, pass, item }) => {
      await calls[0]!.ok(answer({ state }))
      await pass(5000)
      assert.equal(calls.length, 1)
      assert.deepEqual(worker.host.data().storage.watches, [])
      assert.equal(item().text, '0 PRs')
    }, saved(7))
  }
})

test('three checks at a time; the others wait for room', () => watching(async ({ calls }) => {
  assert.deepEqual(calls.map((c) => c.number), [1, 2, 3])
  await calls[1]!.ok(answer({ number: 2 }))
  assert.deepEqual(calls.map((c) => c.number), [1, 2, 3, 4])
}, saved(1, 2, 3, 4, 5)))

test('the status bar sums up the watched PRs', () => watching(async ({ calls, item }) => {
  await calls[0]!.ok(answer(failing))
  await calls[1]!.ok(answer({ number: 8 }))
  assert.equal(item().text, '2 PRs · 1 failing')
  assert.equal(item().tone, 'danger')
  assert.match(item().tooltip, /#7 1 failing · Checks failed\n#8 No checks found · Able to merge/)
}, saved(7, 8)))

test('deactivate cancels the checks and leaves no timer', async () => {
  let seen: Call[] = []
  await watching(async ({ worker, calls, pass }) => {
    seen = calls
    const set = mock.method(globalThis, 'setTimeout')
    const cleared = mock.method(globalThis, 'clearTimeout')
    await calls[0]!.ok()
    const timer = set.mock.calls.at(-1)!.result
    await worker.deactivate()
    assert.ok(cleared.mock.calls.some((c) => c.arguments[0] === timer))
    set.mock.restore()
    cleared.mock.restore()
    assert.equal(calls[1]!.signal.aborted, true)
    await calls[1]!.ok()
    await pass(5000)
    assert.equal(calls.length, 2)
  }, saved(7, 8))
  assert.equal(seen.length, 2)
})

test('watches that cannot be read are not written over, and are read again later', async () => {
  let broken = true
  const written: unknown[] = []
  await watching(async ({ worker }) => {
    await assert.rejects(worker.request('watch.start', pr(8)))
    assert.deepEqual(written, [])
    broken = false
    await worker.request('watch.start', pr(8))
    assert.deepEqual(written, [{ key: 'watches', value: [{ ...pr(7), seconds: null, seen: null }, { ...pr(8), seconds: null, seen: null }] }])
  }, { results: {
    'storage.get': () => { if (broken) throw hostError('unavailable', 'busy'); return { value: [{ ...pr(7), seconds: null }] } },
    'storage.set': (params: unknown) => { written.push(params); return { ok: true } }
  } })
})

const said = (login: string | null, createdAt: string) => ({ createdAt, author: login && { login } })
const review = (login: string, state: string, submittedAt: string | null, onCode = 0) => ({ state, submittedAt, author: { login }, comments: { totalCount: onCode } })
const list = (...nodes: unknown[]) => ({ nodes })
const checks = (state: string) => ({ commits: { nodes: [{ commit: { statusCheckRollup: { contexts: {
  totalCount: 1, checkRunCountsByState: [{ state, count: 1 }], statusContextCountsByState: []
} } } }] } })
const suite = (status: string, workflowRun: unknown = { id: 'w' }) => ({ suites: list({ commit: { checkSuites: list({ status, workflowRun }) } }) })
const asked = (...logins: string[]) => ({ reviewRequests: list(...logins.map((login) => ({ requestedReviewer: { login, avatarUrl: '' } }))) })
const before = '2026-12-29T09:00:00Z'
const after = '2026-12-29T10:01:00Z'

/** The lines of each notification that a PR gives when GitHub answers these, one check after another. */
async function noticesOf(...answers: Record<string, unknown>[]): Promise<string[][]> {
  let bodies: string[][] = []
  await watching(async ({ calls, pass, notices }) => {
    for (const [i, over] of answers.entries()) {
      await calls[i]!.ok(answer(over))
      await pass(120)
    }
    bodies = notices().map((n) => n.body.split('\n'))
  }, saved(7))
  return bodies
}

test('the first check notifies nothing, nor does one without changes', async () => {
  const busy = { ...failing, ...asked('ana'), mergeable: 'CONFLICTING', baseRef: { compare: { behindBy: 3 } }, comments: list(said('ana', before)), reviews: list(review('ana', 'APPROVED', before)) }
  assert.deepEqual(await noticesOf(busy, busy, busy), [])
  assert.deepEqual(await noticesOf({ state: 'MERGED' }), [])
})

test('reviews: each kind, with its author; not the drafts nor the old ones', async () => {
  const old = review('ana', 'APPROVED', before)
  assert.deepEqual(await noticesOf({ reviews: list(old) }, { reviews: list(old,
    review('ana', 'CHANGES_REQUESTED', after, 2), review('bob', 'APPROVED', after), review('eva', 'COMMENTED', after),
    review('copilot-pull-request-reviewer', 'COMMENTED', after, 1), review('leo', 'DISMISSED', after), review('me', 'PENDING', null, 1)
  ) }), [['ana requested changes (2 comments on the code)', 'bob approved', 'eva left a review', 'Copilot finished its review (1 comment on the code)']])
})

test('comments: added up by author; the person\'s own do not notify', async () => {
  assert.deepEqual(await noticesOf({}, {
    comments: list(said('ana', after), said('ana', after), said(null, after), said('me', after)),
    reviews: list(review('ana', 'COMMENTED', after, 1), review('ana', 'COMMENTED', after, 1), review('me', 'COMMENTED', after, 1))
  }), [['ana: 2 new comments', 'ana: 2 new comments on the code', 'Someone: 1 new comment']])
  assert.deepEqual(await noticesOf({}, { comments: list(said('me', after)) }), [])
})

test('review requests: only the new ones, and one asked again', async () => {
  assert.deepEqual(await noticesOf(asked('ana'), asked('ana', 'me'), asked('me'), asked('ana', 'me')),
    [['Your review was requested'], ['Review requested from ana']])
})

test('checks: once when they end, and again on another commit', async () => {
  const passed = { ...checks('SUCCESS'), ...suite('COMPLETED') }
  assert.deepEqual(await noticesOf(checks('IN_PROGRESS'), passed, passed, checks('IN_PROGRESS'), failing, failing), [['Checks passed'], ['Checks: 1 failing']])
  assert.deepEqual(await noticesOf(passed, { ...passed, headRefOid: 'bbb' }), [['Checks passed', 'New commits']])
})

test('checks have not passed while a workflow still runs; an app that never reports does not count', async () => {
  assert.deepEqual(await noticesOf(checks('IN_PROGRESS'), { ...checks('SUCCESS'), ...suite('IN_PROGRESS') }), [])
  assert.deepEqual(await noticesOf(checks('IN_PROGRESS'), { ...checks('SUCCESS'), ...suite('QUEUED', null) }), [['Checks passed']])
})

test('conflict and behind notify once; not knowing is not a change', async () => {
  const conflict = { mergeable: 'CONFLICTING' }
  const unknown = { mergeable: 'UNKNOWN', baseRef: null }
  const behind = (behindBy: number) => ({ baseRef: { compare: { behindBy } } })
  assert.deepEqual(await noticesOf({}, conflict, unknown, conflict), [['Conflicts with the base branch']])
  assert.deepEqual(await noticesOf({}, behind(1), unknown, behind(4)), [['Behind the base branch']])
  assert.deepEqual(await noticesOf(unknown, { ...conflict, ...behind(2) }), [])
})

test('merged or closed notifies, without what no longer matters', async () => {
  assert.deepEqual(await noticesOf({}, { state: 'MERGED', headRefOid: 'bbb', baseRef: { compare: { behindBy: 2 } } }), [['Merged']])
  assert.deepEqual(await noticesOf({}, { state: 'CLOSED', comments: list(said('ana', after)) }), [['Closed', 'ana: 1 new comment']])
})

test('a restart neither repeats a notice nor misses what came meanwhile', async () => {
  let storage: Record<string, unknown> = {}
  const first = { comments: list(said('ana', after)) }
  await watching(async ({ worker, calls, pass, notices }) => {
    await calls[0]!.ok()
    await pass(120)
    await calls[1]!.ok(answer(first))
    assert.equal(notices().length, 1)
    storage = structuredClone(worker.host.data().storage)
  }, saved(7))
  await watching(async ({ calls, pass, notices }) => {
    await calls[0]!.ok(answer(first))
    assert.equal(notices().length, 0)
    await pass(120)
    await calls[1]!.bad()
    assert.equal(notices().length, 0)
  }, { storage: storage as never })
  await watching(async ({ calls, notices }) => {
    await calls[0]!.ok(answer({ ...first, headRefOid: 'bbb' }))
    assert.deepEqual(notices().map((n) => n.body), ['New commits'])
  }, { storage: storage as never })
})

test('a notification fits what Orca accepts, and one refused does not stop the watching', () => watching(async ({ worker, calls, pass, notices }) => {
  await calls[0]!.ok()
  await pass(120)
  await calls[1]!.ok(answer({ title: 'x'.repeat(300), comments: list(...Array.from({ length: 50 }, (_, i) => said(`${i}`.padStart(39, 'u'), after))) }))
  assert.equal(notices()[0]!.title.length, 120)
  assert.ok(notices()[0]!.title.startsWith('app#7 xxx'))
  assert.equal(notices()[0]!.body.length, 1000)
  assert.equal((await worker.request('watch.list')).watches[0]!.error, null)
  await pass(120)
  assert.equal(calls.length, 3)
}, { ...saved(7), results: { 'notifications.show': () => { throw hostError('rate_limited', 'too many') } } }))

test('with terminal-notifier, a click on the notification opens the board, and Orca shows none', () => watching(async ({ calls, pass, notices }) => {
  const shown: string[][] = []
  main.deps.notifier = async (args) => { shown.push(args); return '' }
  await calls[0]!.ok()
  await pass(120)
  await calls[1]!.ok(answer({ title: "It's $(here)", headRefOid: 'bbb' }))
  assert.equal(shown.length, 1)
  const [args] = shown
  const valueOf = (name: string) => args![args!.indexOf(name) + 1]!
  assert.equal(valueOf('-title'), "PR Watch: app#7 It's $(here)")
  assert.equal(valueOf('-message'), 'New commits')
  assert.equal(valueOf('-activate'), 'com.stablyai.orca')
  // A shell runs it: nothing written by other people goes in.
  assert.match(valueOf('-execute'), /^export PATH=[\w/:]+; orca plugin open local\.pr-watch --editor '\/.*\/board\/prs\.prwatch'$/)
  assert.equal(notices().length, 0)
}, saved(7)))

test('the click opens the board with the id Orca installed the plugin under, or the one of a folder', () => {
  const hash = 'a1'.repeat(32)
  assert.equal(main.pluginKey(`/Users/me/Library/Application Support/orca/plugins/ymolinar.pr-watch/${hash}/board/prs.prwatch`), 'ymolinar.pr-watch')
  assert.equal(main.pluginKey('/Users/me/code/pr-watch/board/prs.prwatch'), 'local.pr-watch')
  // It goes in a shell line: nothing but an id is taken from the path.
  assert.equal(main.pluginKey(`/tmp/$(id).pr-watch/${hash}/board/prs.prwatch`), 'local.pr-watch')
})

test('tells when the next check is due, and nothing while one is under way', () => watching(async ({ worker, calls, pass }) => {
  const next = async () => (await worker.request('watch.list')).watches[0]!.next
  await worker.request('watch.start', pr())
  assert.equal(await next(), null)
  await calls[0]!.ok()
  assert.equal(await next(), '2026-12-29T10:02:00.000Z')
  await pass(120)
  assert.equal(await next(), null)
  await calls[1]!.bad()
  // A failure doubles the wait.
  assert.equal(await next(), '2026-12-29T10:06:00.000Z')
}))

test('writes in the language the board tells, also after a restart', async () => {
  await watching(async ({ worker, item }) => {
    assert.equal(item().tooltip, 'PR Watch: no PR is being watched')
    await worker.request('locale.set', { locale: 'es-MX' })
    assert.equal(item().tooltip, 'PR Watch: no se vigila ningún PR')
  })
  await watching(async ({ calls, pass, notices }) => {
    await calls[0]!.ok()
    await pass(120)
    await calls[1]!.ok(answer({ headRefOid: 'bbb' }))
    assert.equal(notices()[0]!.body, 'Commits nuevos')
  }, { storage: { ...saved(7).storage, locale: 'es-MX' } })
})
