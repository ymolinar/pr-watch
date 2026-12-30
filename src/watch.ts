// Watches PRs: one timer for all of them, a few `gh` at a time. A failure never counts as a change nor loses what is saved.
import type { OrcaWorkerApi } from 'orca/worker'
import { plural, tr } from './i18n'
import type { Pr, WatchState } from './protocol'
import { checkArgs, readCheck, type Seen } from './news'
import { isRepo } from './prs'

export const MIN_SECONDS = 15
export const MAX_SECONDS = 3600
const DEFAULT_SECONDS = 120
const AT_ONCE = 3
// Failures double the wait up to this, or up to the PR's own interval when that is longer.
const MAX_BACKOFF_SECONDS = 900
// Orca refuses a notification with more characters.
const MAX_TITLE = 120
const MAX_BODY = 1000

type Watch = {
  repo: string
  number: number
  /** Null follows the general interval. */
  seconds: number | null
  pr: Pr | null
  /** Null until the first check, which notifies nothing. */
  seen: Seen | null
  /** Of the last check, good or bad; 0 before the first. */
  checkedAt: number
  failures: number
  error: string | null
  /** The check in flight. */
  busy: AbortController | null
}

const isSeconds = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= MIN_SECONDS && (value as number) <= MAX_SECONDS
/** Something else would break every check of its PR. */
const isSeen = (value: unknown): value is Seen => {
  const { at, requested } = (value ?? {}) as Record<string, unknown>
  return typeof at === 'string' && Array.isArray(requested)
}
const keyOf = (repo: string, number: number) => `${repo.toLowerCase()}#${number}`
const refuse = (code: string, message: string) => Object.assign(new Error(message), { code })

/** Runs until `stopping` aborts, which also cancels the checks in flight. */
export function createWatcher(orca: OrcaWorkerApi, gh: (args: string[], signal: AbortSignal) => Promise<string>, stopping: AbortSignal,
  /** Shows a notification that opens the board when clicked; rejects when it cannot. */
  showClickable: (title: string, body: string) => Promise<unknown>) {
  const watches = new Map<string, Watch>()
  let general = DEFAULT_SECONDS
  let timer: ReturnType<typeof setTimeout> | undefined
  let loading: Promise<void> | null = null

  /** Reads what is saved, once. When it cannot be read nothing may be written over it, and the next call tries again. */
  const ready = () => (loading ??= load().catch((e) => {
    loading = null
    throw e
  }))

  async function load() {
    await readGeneral()
    const saved = await orca.storage.get('watches')
    for (const item of Array.isArray(saved) ? saved : []) {
      const { repo, number, seconds, seen } = (item ?? {}) as Record<string, unknown>
      if (isRepo(repo) && Number.isInteger(number)) add(repo, number as number, isSeconds(seconds) ? seconds : null, isSeen(seen) ? seen : null)
    }
    changed()
  }

  async function readGeneral() {
    const value = await orca.settings.get('interval').catch((e) => orca.log(`interval not read: ${e}`))
    general = isSeconds(value) ? value : DEFAULT_SECONDS
  }

  const add = (repo: string, number: number, seconds: number | null, seen: Seen | null) =>
    watches.set(keyOf(repo, number), { repo, number, seconds, pr: null, seen, checkedAt: 0, failures: 0, error: null, busy: null })

  const save = () => orca.storage.set('watches', [...watches.values()].map(({ repo, number, seconds, seen }) => ({ repo, number, seconds, seen })))

  function dueAt(w: Watch): number {
    if (!w.checkedAt) return 0
    const seconds = w.seconds ?? general
    return w.checkedAt + 1000 * Math.min(Math.max(seconds, MAX_BACKOFF_SECONDS), seconds * 2 ** w.failures)
  }

  /** Starts the checks that are due and sets the timer for the next one. */
  function schedule() {
    clearTimeout(timer)
    const waiting = [...watches.values()].filter((w) => !w.busy).sort((a, b) => dueAt(a) - dueAt(b))
    let free = AT_ONCE - (watches.size - waiting.length)
    for (const w of waiting) {
      // With no room left, the check that ends schedules again.
      if (free <= 0) return
      const wait = dueAt(w) - Date.now()
      if (wait > 0) {
        timer = setTimeout(schedule, wait)
        return
      }
      free--
      void check(w)
    }
  }

  async function check(w: Watch) {
    const busy = (w.busy = new AbortController())
    orca.panels.post('watch.changed', state())
    try {
      const out = await gh(checkArgs(w.repo, w.number), AbortSignal.any([stopping, busy.signal]))
      if (stopping.aborted || busy.signal.aborted) return
      const { pr, seen, news } = readCheck(out, w.seen)
      const differs = JSON.stringify(seen) !== JSON.stringify(w.seen)
      Object.assign(w, { pr, seen, failures: 0, error: null })
      orca.panels.post('watch.checked', pr)
      if (pr.state !== 'open') {
        watches.delete(keyOf(w.repo, w.number))
        orca.log(`${w.repo}#${w.number} is ${pr.state}: no longer watched`)
      }
      // If this is lost, a restart notifies the same again.
      if (differs || pr.state !== 'open') save().catch((e) => orca.log(`watches not saved: ${e}`))
      if (news.length) void notify(pr, news)
    } catch (e) {
      if (stopping.aborted || busy.signal.aborted) return
      w.failures++
      w.error = e instanceof Error ? e.message : String(e)
      orca.log(`${w.repo}#${w.number} not checked (${w.failures}): ${w.error}`)
    }
    w.busy = null
    w.checkedAt = Date.now()
    changed()
  }

  /** One notification for all that a check found. */
  async function notify(pr: Pr, news: string[]) {
    const title = `${pr.repo.split('/')[1]}#${pr.number} ${pr.title}`.slice(0, MAX_TITLE)
    const body = news.join('\n').slice(0, MAX_BODY)
    try {
      await showClickable(title, body)
      return
    } catch (e) {
      if (stopping.aborted) return
      orca.log(`${pr.repo}#${pr.number}: notification without click: ${e}`)
    }
    orca.host.call('notifications.show', { title, body }).then(
      // Orca's notifications are off, or the system blocks them.
      ({ delivered }) => { if (!delivered) orca.log(`${pr.repo}#${pr.number}: notification not shown`) },
      (e) => orca.log(`${pr.repo}#${pr.number}: notification not shown: ${e}`))
  }

  /** Tells the board and the status bar, and schedules. */
  function changed() {
    if (stopping.aborted) return
    orca.panels.post('watch.changed', state())
    orca.host.call('statusBar.update', { id: 'watch', ...summary() }).catch((e) => orca.log(`status bar not updated: ${e}`))
    schedule()
  }

  const state = (): WatchState => ({
    seconds: general,
    watches: [...watches.values()].map((w) => ({
      repo: w.repo, number: w.number, seconds: w.seconds, checkedAt: w.checkedAt ? new Date(w.checkedAt).toISOString() : null,
      next: w.busy ? null : new Date(dueAt(w)).toISOString(), error: w.error
    }))
  })

  function summary() {
    const all = [...watches.values()]
    const failing = all.filter((w) => w.pr?.checks.tone === 'danger').length
    const unread = all.filter((w) => w.error).length
    const lines = all.map((w) => `#${w.number} ${w.error ? tr('could not be checked') : w.pr ? `${w.pr.checks.label} · ${w.pr.merge.label}` : tr('not checked yet')}`)
    return {
      text: [plural(all.length, '1 PR', '{n} PRs'), ...(failing ? [tr('{n} failing', { n: failing })] : []), ...(unread ? [tr('{n} unread', { n: unread })] : [])].join(' · '),
      tone: failing ? 'danger' as const : unread ? 'warning' as const : 'neutral' as const,
      tooltip: (all.length ? ['PR Watch', ...lines].join('\n') : tr('PR Watch: no PR is being watched')).slice(0, 256)
    }
  }

  orca.settings.onDidChange(({ key }) => {
    if (key === 'interval') void readGeneral().then(changed)
  })
  stopping.addEventListener('abort', () => clearTimeout(timer))
  ready().catch((e) => orca.log(`watches not loaded: ${e}`))

  return {
    /** Tells it all again, in the language of now. */
    async redraw() {
      await ready()
      changed()
    },
    async list() {
      await ready()
      return state()
    },
    async start(repo: string, number: number) {
      await ready()
      if (watches.has(keyOf(repo, number))) return
      add(repo, number, null, null)
      changed()
      await save()
    },
    async stop(repo: string, number: number) {
      await ready()
      const w = watches.get(keyOf(repo, number))
      if (!w) return
      watches.delete(keyOf(repo, number))
      w.busy?.abort()
      changed()
      await save()
    },
    async setSeconds(repo: string, number: number, seconds: unknown) {
      if (seconds !== null && !isSeconds(seconds)) throw refuse('invalid_params', tr('The interval goes from {min} to {max} seconds', { min: MIN_SECONDS, max: MAX_SECONDS }))
      await ready()
      const w = watches.get(keyOf(repo, number))
      if (!w) throw refuse('conflict', tr('#{number} is not being watched', { number }))
      w.seconds = seconds
      changed()
      await save()
    }
  }
}
