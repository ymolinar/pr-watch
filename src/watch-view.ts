// The Start/Stop button of a PR and its menu, in the list and in the page of the PR. The worker holds the state.
import { ago, button, copyText, el, icon, prUrl, reasonOf } from './dom'
import { tr, type Text } from './i18n'
import type { Pr, Watched, WatchState } from './protocol'
import { openRebase } from './rebase-view'

export const WATCH_CSS = `
.watch { display: inline-grid; grid-template-columns: auto auto; margin-right: 4px }
.watch .next { grid-column: 1 / -1; font-size: 10px; line-height: 14px; text-align: center; font-variant-numeric: tabular-nums }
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
  setInterval(() => {
    for (const node of document.querySelectorAll<HTMLElement>('[data-next]')) node.textContent = nextText(node.dataset.next || null)
  }, 1000)
  void readState()
}

/** How long until the next check; null is one under way. */
export function nextText(next: string | null): string {
  if (!next) return tr('Checking…')
  const seconds = Math.max(0, Math.ceil((Date.parse(next) - Date.now()) / 1000))
  return tr('Next in {time}', { time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` })
}

async function readState() {
  try {
    state = await orca.plugin.request('watch.list')
    syncAll()
  } catch (e) {
    fail(tr('Could not read which PRs are watched'), reasonOf(e))
  }
}

/** PRs that closed while on the page: there is nothing left to watch. */
const ended = new Set<string>()

/** Copies the address of the PR, and says so for a moment. With `text`, in words; if not, an icon. */
export function copyButton(pr: Pr, text: boolean): HTMLButtonElement {
  const label = tr('Copy the URL of #{number}', { number: pr.number })
  let timer: ReturnType<typeof setTimeout> | undefined
  const show = (copied: boolean) => {
    node.setAttribute('aria-label', copied ? tr('URL copied') : label)
    node.title = copied ? tr('URL copied') : tr('Copy URL')
    node.replaceChildren(text ? node.title : icon(copied ? 'success' : 'copy'))
  }
  const node = button(label, () => {
    try {
      copyText(prUrl(pr))
    } catch (e) {
      return fail(tr('Could not copy the URL of #{number}', { number: pr.number }), reasonOf(e))
    }
    show(true)
    clearTimeout(timer)
    timer = setTimeout(() => show(false), 1500)
  })
  show(false)
  return node
}

export function watchControl(pr: Pr): HTMLElement {
  const key = keyOf(pr)

  /** `failed` says what could not be done. */
  async function act(failed: Text, work: () => Promise<unknown>) {
    if (pending.has(key)) return
    pending.add(key)
    syncAll()
    try {
      await work()
    } catch (e) {
      fail(tr(failed, { number }), reasonOf(e))
    }
    pending.delete(key)
    syncAll()
  }
  const { repo, number, branch } = pr
  const setSeconds = (seconds: number | null) => void act('Could not change the interval of #{number}', () => orca.plugin.request('watch.interval', { repo, number, seconds }))

  const toggle = button('', () => {
    // It could not be read before: this press tries again.
    if (!state) return void readState()
    if (watchedOf(pr)) void act('Could not stop watching #{number}', () => orca.plugin.request('watch.stop', { repo, number }))
    else void act('Could not start watching #{number}', () => orca.plugin.request('watch.start', { repo, number }))
  })
  const menu = el('div', 'menu')
  menu.popover = 'auto'
  menu.setAttribute('role', 'dialog')
  menu.setAttribute('aria-label', tr('Options of #{number}', { number }))
  const arrow = button(tr('Options of #{number}', { number }), () => {}, '▾')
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
  const rebase = button(tr('Rebase #{number}', { number }), () => {
    menu.hidePopover()
    openRebase(pr)
  }, tr('Rebase…'))
  const worktree = button(tr('Go to the worktree of #{number}', { number }), () => {
    menu.hidePopover()
    void act('Could not open the worktree of #{number}', () => orca.plugin.request('worktree.open', { repo, number, branch }))
  }, tr('Go to worktree'))
  worktree.hidden = true
  menu.append(status, el('label', 'check', general, generalText), el('label', '', tr('Interval, in seconds (15 to 3600)'), seconds), rebase, worktree, copyButton(pr, true))

  const next = el('span', 'next muted')
  const node = el('span', 'watch', toggle, arrow, next, menu)
  function sync() {
    const watched = watchedOf(pr)
    node.hidden = !watched && (pr.state !== 'open' || ended.has(key))
    const busy = !state || pending.has(key)
    const label = watched ? tr('Stop') : tr('Start')
    toggle.className = `toggle${watched ? (watched.error ? ' failed' : ' on') : ''}`
    toggle.setAttribute('aria-disabled', String(pending.has(key)))
    toggle.setAttribute('aria-label', tr(watched ? 'Stop watching #{number}' : 'Start watching #{number}', { number }))
    toggle.replaceChildren(...(watched?.error ? [icon('danger')] : []), label)
    const every = watched && (watched.seconds ?? state!.seconds)
    const checked = !watched ? tr('Not watched. Start it to set its interval.')
      : watched.error ? tr('The last check failed, and will be retried: {error}', { error: watched.error })
      : watched.checkedAt ? tr('Checked {ago}.', { ago: ago(watched.checkedAt) }) : tr('Not checked yet.')
    toggle.title = every ? tr('Watched every {n} s. {checked}', { n: every, checked }) : tr('Start watching')
    status.textContent = checked
    next.hidden = !watched
    if (watched) {
      next.dataset.next = watched.next ?? ''
      next.textContent = nextText(watched.next)
    } else delete next.dataset.next
    generalText.textContent = state ? tr('Use the general interval ({n} s)', { n: state.seconds }) : tr('Use the general interval')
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
