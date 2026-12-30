// The wide tab, opened with board/prs.prwatch. Its frame is sandboxed: data comes only from the worker.
// Build the view with textContent, never innerHTML: PR titles are written by other people.
// Columns, sizes and tones are those of Orca's Tasks view (1.4.326, MIT); icons are Lucide's (ISC).
import { DIALOG_CSS } from './dialog'
import { createDetail, DETAIL_CSS } from './detail-view'
import { ago, avatar, button, el, icon, KINDS, loadAvatars, openExternal, pill, prUrl, reasonOf } from './dom'
import { languageNow, plural, setLocale, tr, type Text } from './i18n'
import type { Distance, Pr } from './protocol'
import { copyButton, startWatchView, WATCH_CSS, watchControl } from './watch-view'
import { DEFAULT_QUERY, isDraftOnly, PEOPLE, peopleOf, STATES, stateOf, valuesOf, withDraftOnly, withPeople, withState, withValues, type Field } from './query'

// Orca's language comes with the first document, after this module loads: no text can be written before.
;(await orca.document!.session()).dispose()
setLocale(orca.locale)
document.documentElement.lang = languageNow()

const CSS = `
:root { --line: color-mix(in srgb, var(--orca-border) 50%, transparent); --cols: 96px minmax(360px, 2fr) 132px 176px 144px 104px 176px;
  --success: #047857; --warning: #b45309; --danger: #be123c; --open: #059669; --merged: #7c3aed }
:root.dark { color-scheme: dark; --success: #a7f3d0; --warning: #fde68a; --danger: #fecdd3; --open: #34d399; --merged: #c4b5fd }
* { box-sizing: border-box }
[hidden] { display: none !important }
body { margin: 0; height: 100vh; display: flex; flex-direction: column; background: var(--orca-background); color: var(--orca-foreground); font: 13px var(--orca-font-sans, system-ui) }
svg { width: 12px; height: 12px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round }
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer }
button:disabled { cursor: default; opacity: .4 }
button:focus-visible { outline: 2px solid var(--orca-ring) }
main:focus-visible { outline: 2px solid var(--orca-ring); outline-offset: -2px }
main { flex: 0 1 auto; min-height: 0; overflow: auto }
.row { display: grid; grid-template-columns: var(--cols); min-width: 1188px; min-height: 48px; background: var(--orca-background); border-bottom: 1px solid var(--line) }
.row:not(.head):not(.loading) { cursor: pointer }
.row:not(.head):not(.loading):hover { background: var(--orca-accent) }
.row > * { display: flex; align-items: center; min-width: 0; padding: 10px 12px 10px 0 }
.row > :nth-child(1) { position: sticky; left: 0; z-index: 1; padding-left: 16px; background: inherit }
.row > :nth-child(2) { position: sticky; left: 96px; z-index: 1; background: inherit; border-right: 1px solid var(--line); margin-right: 12px; padding-left: 12px }
.head { position: sticky; top: 0; z-index: 2; min-height: 32px; background: color-mix(in srgb, var(--orca-muted) 25%, var(--orca-background)); color: var(--orca-muted-foreground); font-size: 11px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase }
.head > * { padding-top: 0; padding-bottom: 0 }
.id { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border: 1px solid var(--line); border-radius: 6px; color: var(--orca-muted-foreground); font: 11px var(--orca-font-mono, monospace) }
.id.open svg { color: var(--open) }
.id.merged svg { color: var(--merged) }
.id.closed svg { color: var(--danger) }
.external { display: inline-flex; padding: 6px; border-radius: 6px; color: var(--orca-muted-foreground) }
.external:hover { background: var(--orca-muted); color: var(--orca-foreground) }
.tools { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 16px; border-bottom: 1px solid var(--line) }
.tools button, .tools input:not([type=checkbox]) { height: 28px; padding: 0 10px; border: 1px solid var(--line); border-radius: 6px; font-size: 12px }
.tools button { display: inline-flex; align-items: center; gap: 6px }
.tools button:hover:enabled { background: var(--orca-muted) }
.tools input:not([type=checkbox]) { min-width: 0; color: inherit; background: var(--orca-background); font-family: inherit }
.tools input:focus-visible { outline: 2px solid var(--orca-ring) }
.tools [type=search] { flex: 1 1 260px }
.segments { display: inline-flex }
.segments button { border-radius: 0; margin-left: -1px }
.segments button:first-child { border-radius: 6px 0 0 6px; margin: 0 }
.segments button:last-child { border-radius: 0 6px 6px 0 }
.tools button[aria-pressed=true] { background: var(--orca-accent); color: var(--orca-accent-foreground, inherit); font-weight: 600 }
.menu { position: fixed; inset: auto; position-area: bottom span-right; position-try-fallbacks: flip-inline; margin: 4px 0; width: 280px; max-height: 70vh; overflow: auto; padding: 12px; border: 1px solid var(--orca-border); border-radius: 8px; background: var(--orca-popover, var(--orca-background)); color: inherit; box-shadow: 0 8px 24px #0004 }
.menu:popover-open { display: grid; gap: 10px }
.menu label { display: grid; gap: 4px; font-size: 12px }
.menu .check { display: flex; align-items: center; gap: 8px; overflow-wrap: anywhere }
.chips { display: flex; flex-wrap: wrap; gap: 4px }
.chips:empty { display: none }
.row:not(.head) > :last-child { padding-top: 3px; padding-bottom: 3px }
.row > .title { flex-direction: column; align-items: stretch; justify-content: center; gap: 2px }
.line { display: flex; align-items: center; gap: 8px; min-width: 0 }
.line .open { padding: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; text-align: left }
.line .open:hover { text-decoration: underline }
.repo { flex: none; font-size: 11px }
.muted { color: var(--orca-muted-foreground) }
.meta { flex-wrap: wrap; gap: 2px 10px; font-size: 12px }
.meta > :empty { display: none }
.label { padding: 3px 6px; border-radius: 99px; font-size: 10px; font-weight: 500; line-height: 1; color: color-mix(in srgb, var(--c) 40%, var(--orca-foreground)); background: color-mix(in srgb, var(--c) 18%, transparent); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 30%, transparent) }
.reviewers { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 6px; border: 1px solid var(--line); border-radius: 99px; font-size: 10px }
.avatar { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 99px; background: var(--orca-muted); font-size: 9px; font-weight: 600; object-fit: cover }
.pill { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; padding: 2px 8px; border: 1px solid var(--line); border-radius: 99px; color: var(--orca-muted-foreground); font-size: 10px; font-weight: 500 }
.pill span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.pill.success { color: var(--success); background: #10b9811a; border-color: #10b9814d }
.pill.warning { color: var(--warning); background: #f59e0b1a; border-color: #f59e0b4d }
.pill.danger { color: var(--danger); background: #f43f5e1a; border-color: #f43f5e4d }
.updated { color: var(--orca-muted-foreground); font-size: 11px }
.bone { height: 12px; border-radius: 6px; background: var(--orca-muted); animation: pulse 2s infinite }
.empty { padding: 40px 16px; text-align: center }
.empty p { margin: 0 0 8px }
.error { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 16px; border-bottom: 1px solid var(--line); color: var(--orca-destructive); background: color-mix(in srgb, var(--orca-destructive) 10%, transparent); overflow-wrap: anywhere }
.error button { flex: none; padding: 4px 10px; border: 1px solid currentColor; border-radius: 6px }
nav { flex: none; display: flex; align-items: center; justify-content: center; gap: 4px; padding: 12px 16px; border-top: 1px solid var(--line); color: var(--orca-muted-foreground) }
nav button { min-width: 32px; height: 32px; padding: 0 8px; border-radius: 6px }
nav button:hover:enabled { background: var(--orca-muted); color: var(--orca-foreground) }
nav button[aria-current] { background: var(--orca-primary); color: var(--orca-primary-foreground); opacity: 1 }
.spin { animation: spin 1s linear infinite }
@keyframes pulse { 50% { opacity: .5 } }
@keyframes spin { to { transform: rotate(1turn) } }
@media (prefers-reduced-motion: reduce) { .bone, .spin { animation: none } }`

let list: { prs: Pr[]; pages: number } | null = null
let page = 0
let loading: number | null = null
let failure: { what: string; reason: string; retry?: () => void } | null = null
/** The list request in flight; a newer one takes its place. */
let current: AbortController | null = null
/** The GitHub repositories open in Orca; null until they are known. */
let projects: string[] | null = null
/** What is remembered between sessions. `repos` null is all the projects, those added later too. */
let view: { query: string; repos: string[] | null } = { query: DEFAULT_QUERY, repos: null }
const chosen = () => (projects ?? []).filter((repo) => !view.repos || view.repos.includes(repo))

async function start() {
  failure = null
  loading = 0
  render()
  try {
    // First: the worker writes texts too. Without it they come in the language it had.
    await orca.plugin.request('locale.set', { locale: orca.locale }).catch((e) => console.error('language not told', e))
    const [repos, saved] = await Promise.all([orca.plugin.request('repos.list'), orca.storage.get('view')])
    projects = repos
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      if (typeof saved.query === 'string') view.query = saved.query
      // A project closed in Orca is forgotten; with none left, all of them show.
      const kept = Array.isArray(saved.repos) ? repos.filter((repo) => (saved.repos as unknown[]).includes(repo)) : []
      view.repos = kept.length ? kept : null
    }
  } catch (e) {
    loading = null
    failure = { what: tr('Could not load your Orca projects'), reason: reasonOf(e), retry: () => void start() }
    render()
    return
  }
  syncTools()
  void load(0)
}

/** Changes the filters. The rows on screen go: they answered the old ones. */
function apply(next: Partial<typeof view>) {
  if (!projects) return
  view = { ...view, ...next }
  syncTools()
  orca.storage.set('view', view).catch((e) => console.error('filters not saved', e))
  list = null
  // Waits a little, so that several changes in a row ask GitHub once.
  void load(0, 400)
}

async function load(target: number, wait = 0): Promise<void> {
  current?.abort()
  const mine = (current = new AbortController())
  // A redraw takes away the button that was pressed: the keyboard goes on from the list.
  if (document.activeElement !== document.body && !tools.contains(document.activeElement)) main.focus()
  failure = null
  const repos = chosen()
  loading = repos.length ? target : null
  render()
  if (!repos.length) return
  if (wait) await new Promise((done) => setTimeout(done, wait))
  if (current !== mine) return
  const moved = !list || target !== page
  try {
    const got = await orca.plugin.request('prs.list', { page: target, repos, query: view.query }, { timeoutMs: 40000, signal: mine.signal })
    if (current !== mine) return
    // The results shrank since the page was offered.
    if (target && target >= got.pages) return load(Math.max(0, got.pages - 1))
    list = got
    page = target
  } catch (e) {
    if (current !== mine) return
    // The list on screen stays: a failure says nothing about the PRs.
    failure = { what: tr('Could not load the pull requests'), reason: reasonOf(e), retry: () => void load(target) }
  }
  loading = null
  render()
  if (!failure) {
    if (moved) main.scrollTop = 0
    void loadAvatars()
    void loadDistances(mine)
  }
}

/** Tells how far each open PR on screen is from its base: GitHub's search does not say. `mine` is the request that brought the list. */
async function loadDistances(mine: AbortController): Promise<void> {
  const prs = list!.prs.filter((pr) => pr.state === 'open')
  if (!prs.length) return
  try {
    const got = await orca.plugin.request('prs.distance', { prs: prs.map(({ repo, number }) => ({ repo, number })) }, { timeoutMs: 40000, signal: mine.signal })
    if (current !== mine) return
    const byKey = new Map(prs.map((pr, i) => [keyOf(pr), got[i] ?? null]))
    // A check of a watched PR may have come first, with a newer answer.
    for (const pr of list!.prs) pr.distance ??= byKey.get(keyOf(pr)) ?? null
    // Only the text changes: the keyboard's focus stays where it is.
    for (const node of main.querySelectorAll<HTMLElement>('[data-distance]')) {
      node.textContent = distanceText(list!.prs.find((pr) => keyOf(pr) === node.dataset.distance)?.distance)
    }
  } catch (e) {
    if (current !== mine) return
    failure = { what: tr('Could not compare the pull requests with their base'), reason: reasonOf(e), retry: () => { failure = null; render(); void loadDistances(mine) } }
    render()
  }
}

const distanceText = (distance: Distance | null | undefined) => (distance ? tr('{behind} behind, {ahead} ahead', distance) : '')

async function openPr(pr: Pr) {
  try {
    await openExternal(prUrl(pr))
  } catch (e) {
    failure = { what: tr('Could not open #{number}', { number: pr.number }), reason: reasonOf(e) }
    render()
  }
}

function row(pr: Pr): HTMLElement {
  const kind = pr.state === 'open' && pr.draft ? 'draft' : pr.state
  const id = el('span', `id ${kind}`, icon(({ open: 'pr', draft: 'draft', merged: 'merge', closed: 'closed' } as const)[kind]), `#${pr.number}`)
  id.title = tr('{state} pull request', { state: tr(KINDS[kind]) })

  const title = button(`${pr.title}, #${pr.number}`, () => showDetail(pr), pr.title)
  title.className = 'open'
  title.dataset.pr = keyOf(pr)
  title.title = pr.title
  const meta = el('div', 'line meta muted', el('span', '', pr.author ?? tr('unknown author')))
  if (pr.draft) meta.append(el('span', '', `· ${tr('Draft')}`))
  meta.append(el('span', 'line', icon('files'), `${plural(pr.files, '1 file', '{n} files')} +${pr.additions} -${pr.deletions}`))
  if (pr.state === 'open') {
    const distance = el('span', '', distanceText(pr.distance))
    distance.dataset.distance = keyOf(pr)
    distance.title = tr('Commits behind and ahead of its base branch')
    meta.append(distance)
  }
  for (const { name, color } of pr.labels) {
    const label = el('span', 'label', name)
    label.style.setProperty('--c', `#${color}`)
    meta.append(label)
  }

  const first = pr.reviewers[0]
  const reviewers = first ? el('span', 'reviewers muted', avatar(first.login, first.avatarUrl)) : el('span', 'muted', '-')
  if (pr.reviewers.length > 1) reviewers.append(`+${pr.reviewers.length - 1}`)
  reviewers.title = first ? `${pr.review}: ${pr.reviewers.map((r) => r.login).join(', ')}` : pr.review
  reviewers.setAttribute('role', 'img')
  reviewers.setAttribute('aria-label', reviewers.title)

  const updated = el('div', 'updated', ago(pr.updatedAt))
  updated.dataset.iso = pr.updatedAt
  updated.title = new Date(pr.updatedAt).toLocaleString(orca.locale)

  const open = button(tr('Open #{number} in GitHub', { number: pr.number }), () => void openPr(pr), icon('external'))
  open.className = 'external'
  open.title = tr('Open in GitHub')
  const copy = copyButton(pr, false)
  copy.className = 'external'

  const node = cells('row',
    el('div', '', id),
    el('div', 'title', el('div', 'line', title, el('span', 'repo muted', pr.repo)), meta),
    el('div', '', reviewers),
    el('div', '', pill(pr.checks, pr.checks.tone)),
    el('div', '', pill(pr.merge, 'merge')),
    updated,
    el('div', '', watchControl(pr), copy, open))
  node.dataset.row = keyOf(pr)
  // For the mouse; the title is the button the keyboard uses.
  node.onclick = (event) => {
    if (!(event.target as Element).closest('button, .watch') && getSelection()?.isCollapsed !== false) showDetail(pr)
  }
  return node
}

/** Puts a fresh answer in its row, cell by cell: an open menu or the keyboard's focus stays where it is. */
function updateRow(pr: Pr) {
  const at = list?.prs.findIndex((other) => keyOf(other) === keyOf(pr)) ?? -1
  if (at < 0) return
  pr = { ...pr, distance: pr.distance ?? list!.prs[at]!.distance }
  list!.prs[at] = pr
  const old = [...main.querySelectorAll<HTMLElement>('[data-row]')].find((node) => node.dataset.row === keyOf(pr))
  if (!old) return
  const cellsNow = [...row(pr).children]
  // The last cell holds the watch control, which follows its own state.
  for (const [i, cell] of [...old.children].entries()) {
    if (i < cellsNow.length - 1 && !cell.isEqualNode(cellsNow[i]!)) cell.replaceWith(cellsNow[i]!)
  }
  void loadAvatars()
}

const keyOf = (pr: Pr) => `${pr.repo}#${pr.number}`

function cells(className: string, ...children: HTMLElement[]): HTMLElement {
  const node = el('div', className, ...children)
  node.setAttribute('role', 'row')
  for (const child of children) child.setAttribute('role', className.includes('head') ? 'columnheader' : 'cell')
  return node
}

function skeleton(): HTMLElement {
  const node = el('div', 'row loading', ...[48, 320, 48, 88, 88, 64, 96].map((width) => {
    const bone = el('div', 'bone')
    bone.style.width = `${width}px`
    return el('div', '', bone)
  }))
  node.setAttribute('aria-hidden', 'true')
  return node
}

/** The first page, the last, and two around the current one; null where some are left out. */
function pageNumbers(total: number): (number | null)[] {
  const shown = Array.from({ length: total }, (_, i) => i).filter((i) => total <= 9 || i === 0 || i === total - 1 || Math.abs(i - page) <= 2)
  return shown.flatMap((i, at) => (at && i - shown[at - 1]! > 1 ? [null, i] : [i]))
}

function pagination(pages: number): HTMLElement {
  const go = (label: string, target: number, content: Node | string) => {
    const node = button(label, () => void load(target), content)
    node.disabled = loading !== null || target < 0 || target >= pages
    return node
  }
  const nav = el('nav', '', go(tr('Previous page'), page - 1, tr('‹ Previous')))
  nav.setAttribute('aria-label', tr('Pagination'))
  for (const i of pageNumbers(pages)) {
    if (i === null) {
      nav.append('…')
      continue
    }
    const node = go(tr('Page {n}', { n: i + 1 }), i, loading === i ? icon('loading') : String(i + 1))
    if (i === page) node.setAttribute('aria-current', 'page')
    nav.append(node)
  }
  nav.append(go(tr('Next page'), page + 1, tr('Next ›')))
  return nav
}

const HEAD = ['ID', tr('Title / Context'), tr('Reviewers'), tr('Checks'), tr('Merge'), tr('Updated'), '']
const main = el('main')
main.setAttribute('role', 'table')
main.setAttribute('aria-label', tr('Pull requests'))
main.tabIndex = 0
const banner = el('div')
const pager = el('div')

/** Buttons of which one is on, with the name of each. */
function segments<T extends string>(label: string, options: readonly T[], names: Record<T, Text>, pick: (option: T) => void) {
  const node = el('div', 'segments')
  node.setAttribute('role', 'group')
  node.setAttribute('aria-label', label)
  const buttons = options.map((option) => {
    const name = tr(names[option])
    return button(name, () => pick(option), name)
  })
  node.append(...buttons)
  return { node, sync: (on: T | null) => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i] === on))) }
}

function menu(name: string): { opener: HTMLButtonElement; body: HTMLElement } {
  const opener = el('button') as HTMLButtonElement
  opener.type = 'button'
  const body = el('div', 'menu')
  body.popover = 'auto'
  body.setAttribute('role', 'dialog')
  body.setAttribute('aria-label', name)
  opener.popoverTargetElement = body
  return { opener, body }
}

function checkbox(text: string, checked: boolean, onChange: (on: boolean) => void): { node: HTMLElement; input: HTMLInputElement } {
  const input = el('input') as HTMLInputElement
  input.type = 'checkbox'
  input.checked = checked
  input.onchange = () => onChange(input.checked)
  return { node: el('label', 'check', input, text), input }
}

const states = segments(tr('State'), STATES, { open: 'Open', merged: 'Merged', closed: 'Closed', all: 'All' }, (state) => apply({ query: withState(view.query, state) }))
const people = segments(tr('People'), PEOPLE, { everyone: 'Everyone', mine: 'Mine', reviewing: 'Reviewing' }, (who) => apply({ query: withPeople(view.query, who) }))
const repoMenu = menu(tr('Projects'))
const filterMenu = menu(tr('Filters'))

const search = el('input') as HTMLInputElement
search.type = 'search'
search.maxLength = 1000
search.placeholder = tr('Search GitHub PRs...')
search.setAttribute('aria-label', tr('Search, in GitHub syntax'))
const applySearch = () => {
  const query = search.value.trim()
  if (query !== view.query) apply({ query })
}
search.onchange = applySearch
// Enter, and the clear button, which fires no `change`.
search.addEventListener('search', applySearch)

const refresh = button(tr('Refresh'), () => void (projects ? load(page) : start()))
refresh.title = tr('Refresh')

const users = el('datalist')
users.id = 'users'
const labels = el('datalist')
labels.id = 'labels'
const hint = el('div', 'muted')
const FIELDS: [Field, Text][] = [['author', 'Author'], ['assignee', 'Assignee'], ['review-requested', 'Review from'], ['reviewed-by', 'Reviewed by'], ['label', 'Label']]
const inputs = FIELDS.map(([field, name]) => {
  const input = el('input') as HTMLInputElement
  input.setAttribute('list', field === 'label' ? 'labels' : 'users')
  input.placeholder = field === 'label' ? tr('Add a label') : tr('Login or @me')
  input.onchange = () => {
    const value = input.value.trim()
    // Labels add up; GitHub writes logins without the @, except @me.
    const values = field === 'label' ? [...new Set([...valuesOf(view.query, field), value])] : [/^@me$/i.test(value) ? '@me' : value.replace(/^@/, '')]
    apply({ query: withValues(view.query, field, values) })
  }
  return { field, input, node: el('label', '', tr(name), input) }
})
const chips = el('div', 'chips')
const draft = checkbox(tr('Draft only'), false, (on) => apply({ query: withDraftOnly(on ? withState(view.query, 'open') : view.query, on) }))
filterMenu.body.append(...inputs.map((i) => i.node), chips, draft.node, hint, users, labels)

/** The repositories the suggestions on hand are for. */
let suggested = ''
filterMenu.body.addEventListener('toggle', async (event) => {
  const repos = chosen()
  const key = repos.join(' ')
  if ((event as ToggleEvent).newState !== 'open' || !repos.length || key === suggested) return
  suggested = key
  hint.textContent = tr('Loading suggestions…')
  try {
    const got = await orca.plugin.request('filters.options', { repos }, { timeoutMs: 40000 })
    if (suggested !== key) return
    const options = (values: string[]) => values.map((value) => Object.assign(el('option'), { value }))
    users.replaceChildren(...options(['@me', ...got.users]))
    labels.replaceChildren(...options(got.labels))
    hint.textContent = ''
  } catch {
    if (suggested !== key) return
    suggested = ''
    hint.textContent = tr('No suggestions: GitHub did not answer. You can still type a value.')
  }
})

const tools = el('div', 'tools', repoMenu.opener, repoMenu.body, states.node, people.node, filterMenu.opener, filterMenu.body, search, refresh)
tools.setAttribute('role', 'toolbar')
tools.setAttribute('aria-label', tr('Filters'))

const listView = [tools, banner, main, pager]
const detail = createDetail((pr) => {
  detail.node.hidden = true
  for (const node of listView) node.hidden = false
  const opener = [...main.querySelectorAll<HTMLElement>('[data-pr]')].find((node) => node.dataset.pr === keyOf(pr))
  ;(opener ?? main).focus({ preventScroll: true })
})
document.body.append(...listView, detail.node)

/** The list stays as it was underneath: filters, page and scroll. */
function showDetail(pr: Pr) {
  for (const node of listView) node.hidden = true
  detail.node.hidden = false
  detail.show(pr)
}

/** Shows the filters in force. The controls stay in place, so the keyboard keeps its focus. */
function syncTools() {
  const { query } = view
  search.value = query
  states.sync(stateOf(query))
  people.sync(peopleOf(query))
  for (const { field, input } of inputs) input.value = field === 'label' ? '' : (valuesOf(query, field)[0] ?? '')
  const on = valuesOf(query, 'label')
  chips.replaceChildren(...on.map((name) =>
    button(tr('Remove label {name}', { name }), () => apply({ query: withValues(view.query, 'label', on.filter((other) => other !== name)) }), `${name} ✕`)))
  draft.input.checked = isDraftOnly(query)
  const count = FIELDS.reduce((sum, [field]) => sum + valuesOf(query, field).length, 0) + Number(draft.input.checked)
  filterMenu.opener.textContent = `${count ? tr('Filters ({n})', { n: count }) : tr('Filters')} ▾`
  syncRepos()
}

const repoChecks = new Map<string, HTMLInputElement>()
const all = checkbox(tr('All projects'), true, (on) => apply({ repos: on ? null : [] }))

function syncRepos() {
  const repos = projects ?? []
  if (repos.join() !== [...repoChecks.keys()].join()) {
    repoChecks.clear()
    repoMenu.body.replaceChildren(all.node, ...repos.map((repo) => {
      const { node, input } = checkbox(repo, true, () => {
        const picked = repos.filter((r) => repoChecks.get(r)!.checked)
        apply({ repos: picked.length === repos.length ? null : picked })
      })
      repoChecks.set(repo, input)
      return node
    }))
  }
  const on = chosen()
  for (const [repo, input] of repoChecks) input.checked = on.includes(repo)
  all.input.checked = on.length === repos.length
  all.input.indeterminate = on.length > 0 && on.length < repos.length
  repoMenu.opener.textContent = `${!view.repos ? tr('All projects') : on.length === 1 ? on[0] : tr('{n} projects', { n: on.length })} ▾`
}

function render() {
  main.setAttribute('aria-busy', String(loading !== null))
  main.replaceChildren(cells('row head', ...HEAD.map((name) => el('div', '', name))))
  if (list) main.append(...list.prs.map(row))
  else if (loading !== null) main.append(...Array.from({ length: 12 }, skeleton))
  const empty = !projects || loading !== null || failure ? null
    : !projects.length ? [tr('No GitHub projects in Orca'), tr('Add a project with a GitHub remote to Orca, then refresh.')]
    : !chosen().length ? [tr('No projects chosen'), tr('Choose at least one in the projects menu.')]
    : list && !list.prs.length ? [tr('No matching pull requests'), tr('Change the filters or choose other projects.')] : null
  if (empty) main.append(el('div', 'empty', el('p', '', empty[0]!), el('p', 'muted', empty[1]!)))
  refresh.replaceChildren(icon(loading !== null ? 'loading' : 'refresh'))

  banner.replaceChildren()
  if (failure) {
    const { what, reason, retry } = failure
    const error = el('div', 'error', el('span', '', `${what}: ${reason}`), ...(retry ? [button(tr('Retry'), retry, tr('Retry'))] : []))
    error.setAttribute('role', 'alert')
    banner.append(error)
  }
  pager.replaceChildren(...(list && list.pages > 1 ? [pagination(list.pages)] : []))
}

document.head.append(el('style', '', CSS + DETAIL_CSS + WATCH_CSS + DIALOG_CSS))
startWatchView(updateRow, (what, reason) => {
  // The detail covers the list: the error goes where the button is.
  if (!detail.node.hidden) return detail.fail(`${what}: ${reason}`)
  failure = { what, reason }
  render()
})
syncTools()
void start()
// Keeps "5 minutes ago" true while the tab stays open.
setInterval(() => {
  for (const node of document.querySelectorAll<HTMLElement>('[data-iso]')) node.textContent = ago(node.dataset.iso!)
}, 60000)
