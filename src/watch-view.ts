// The Start/Stop button of a PR and its menu, in the list and in the page of the PR. The worker holds the state.
import { ago, button, el, icon, reasonOf } from './dom'
import type { Pr, Watched, WatchState } from './protocol'
import { openRebase } from './rebase-view'

export const WATCH_CSS = `
.watch { display: inline-flex; margin-right: 4px }
.watch > button { display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 26px; padding: 0 8px; border: 1px solid var(--line); font-size: 12px }
.watch > button:hover { background: var(--orca-muted) }
.watch > button[aria-disabled=true] { cursor: default; opacity: .4 }
.watch > .toggle { min-width: 58px; border-radius: 6px 0 0 6px }
.watch > .toggle.on { color: var(--success) }
.watch > .toggle.failed { color: var(--warning) }
.watch > .arrow { margin-left: -1px; padding: 0 6px; border-radius: 0 6px 6px 0 }
.watch .menu { cursor: default; font-size: 12px; white-space: normal; overflow-wrap: anywhere }
.watch .menu button { justify-self: start; height: 28px; padding: 0 10px; border: 1px solid var(--line); border-radius: 6px }
.watch .menu button:hover { background: var(--orca-muted) }
.watch input[type=number] { height: 28px; padding: 0 10px; border: 1px solid var(--line); border-radius: 6px; color: inherit; background: var(--orca-background); font: inherit }
.watch input:focus-visible { outline: 2px solid var(--orca-ring) }`

/** Null until the worker answers. */
let state: WatchState | null = null
/** The PRs with an action under way: one at a time each. */
const pending = new Set<string>()
/** How each control on the page redraws itself. */
const syncs = new WeakMap<Element, () => void>()
let fail = (_what: string, _reason: string): void => {}

const keyOf = (pr: { repo: string; number: number }) => `${pr.repo.toLowerCase()}#${pr.number}`
const watchedOf = (pr: Pr): Watched | undefined => state?.watches.find((w) => keyOf(w) === keyOf(pr))

function syncAll() {
  for (const node of document.querySelectorAll('.watch')) syncs.get(node)?.()
}

/** `onChecked` receives each fresh answer about a watched PR; `onError`, what failed and why. */
export function startWatchView(onChecked: (pr: Pr) => void, onError: typeof fail): void {
  fail = onError
  orca.plugin.on('watch.changed', (next) => {
    state = next
    syncAll()
  })
  orca.plugin.on('watch.checked', (pr) => {
    if (pr.state !== 'open') ended.add(keyOf(pr))
    else ended.delete(keyOf(pr))
    onChecked(pr)
  })
  void readState()
}

async function readState() {
  try {
    state = await orca.plugin.request('watch.list')
    syncAll()
  } catch (e) {
    fail('Could not read which PRs are watched', reasonOf(e))
  }
}

/** PRs that closed while on the page: there is nothing left to watch. */
const ended = new Set<string>()

export function watchControl(pr: Pr): HTMLElement {
  const key = keyOf(pr)

  async function act(what: string, work: () => Promise<unknown>) {
    if (pending.has(key)) return
    pending.add(key)
    syncAll()
    try {
      await work()
    } catch (e) {
      fail(`Could not ${what} #${pr.number}`, reasonOf(e))
    }
    pending.delete(key)
    syncAll()
  }
  const { repo, number, branch } = pr
  const setSeconds = (seconds: number | null) => void act('change the interval of', () => orca.plugin.request('watch.interval', { repo, number, seconds }))

  const toggle = button('', () => {
    // It could not be read before: this press tries again.
    if (!state) return void readState()
    if (watchedOf(pr)) void act('stop watching', () => orca.plugin.request('watch.stop', { repo, number }))
    else void act('start watching', () => orca.plugin.request('watch.start', { repo, number }))
  })
  const menu = el('div', 'menu')
  menu.popover = 'auto'
  menu.setAttribute('role', 'dialog')
  menu.setAttribute('aria-label', `Options of #${number}`)
  const arrow = button(`Options of #${number}`, () => {}, '▾')
  arrow.className = 'arrow'
  arrow.popoverTargetElement = menu

  const status = el('div', 'muted')
  const general = el('input') as HTMLInputElement
  general.type = 'checkbox'
  const generalText = el('span')
  const seconds = el('input') as HTMLInputElement
  seconds.type = 'number'
  seconds.min = '15'
  seconds.max = '3600'
  seconds.step = '1'
  seconds.required = true
  general.onchange = () => setSeconds(general.checked ? null : state!.seconds)
  seconds.onchange = () => {
    if (seconds.reportValidity()) setSeconds(seconds.valueAsNumber)
  }
  const rebase = button(`Rebase #${number}`, () => {
    menu.hidePopover()
    openRebase(pr)
  }, 'Rebase…')
  const worktree = button(`Go to the worktree of #${number}`, () => {
    menu.hidePopover()
    void act('open the worktree of', () => orca.plugin.request('worktree.open', { repo, number, branch }))
  }, 'Go to worktree')
  worktree.hidden = true
  menu.append(status, el('label', 'check', general, generalText), el('label', '', 'Interval, in seconds (15 to 3600)', seconds), rebase, worktree)

  const node = el('span', 'watch', toggle, arrow, menu)
  function sync() {
    const watched = watchedOf(pr)
    node.hidden = !watched && (pr.state !== 'open' || ended.has(key))
    const busy = !state || pending.has(key)
    const label = watched ? 'Stop' : 'Start'
    toggle.className = `toggle${watched ? (watched.error ? ' failed' : ' on') : ''}`
    toggle.setAttribute('aria-disabled', String(pending.has(key)))
    toggle.setAttribute('aria-label', `${label} watching #${number}`)
    toggle.replaceChildren(...(watched?.error ? [icon('danger')] : []), label)
    const every = watched && (watched.seconds ?? state!.seconds)
    const checked = !watched ? 'Not watched. Start it to set its interval.'
      : watched.error ? `The last check failed, and will be retried: ${watched.error}`
      : watched.checkedAt ? `Checked ${ago(watched.checkedAt)}.` : 'Not checked yet.'
    toggle.title = every ? `Watched every ${every} s. ${checked}` : 'Start watching'
    status.textContent = checked
    generalText.textContent = `Use the general interval${state ? ` (${state.seconds} s)` : ''}`
    general.checked = watched?.seconds == null
    general.disabled = busy || !watched
    seconds.disabled = busy || !watched || watched.seconds === null
    // Not while it is being typed.
    if (document.activeElement !== seconds) seconds.value = String(every ?? state?.seconds ?? '')
  }
  // "Checked 2 minutes ago" is true when it is read.
  menu.addEventListener('beforetoggle', sync)
  // Asked each time: worktrees come and go. If it cannot be known the button stays, and pressing it tells why.
  menu.addEventListener('toggle', async (e) => {
    if ((e as ToggleEvent).newState === 'open') worktree.hidden = !(await orca.plugin.request('worktree.has', { repo, number, branch }).catch(() => true))
  })
  syncs.set(node, sync)
  sync()
  return node
}
