// One PR: header, actions, status strip, and the Conversation, Checks and Files tabs, laid out as Orca's own page.
import { ACTIONS, openAction } from './actions-view'
import { diffLines } from './diff'
import { ago, avatar, button, el, icon, KINDS, loadAvatars, openExternal, pill, reasonOf } from './dom'
import { tr, type Text } from './i18n'
import type { Action, Check, Comment, Entry, Pr, PrDetail, PrFile } from './protocol'
import { safeHtml } from './safe-html'
import { watchControl } from './watch-view'

export const DETAIL_CSS = `
.detail { flex: 1; min-height: 0; display: flex; flex-direction: column }
.detail > * { flex: none }
.bar { display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 24px; color: var(--orca-muted-foreground) }
.bar .grow { flex: 1 }
.bar .external { align-items: center; gap: 6px; font-size: 12px }
.bar .external:first-child { margin-left: -6px }
.bar .external svg { width: 14px; height: 14px }
.detail h1 { margin: 0; padding: 4px 24px 0; font-size: 18px; font-weight: 600; line-height: 1.375; overflow-wrap: anywhere }
.facts { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 8px 24px; color: var(--orca-muted-foreground); font-size: 12px }
.facts .id { font-family: inherit }
.facts .label { padding: 4px 7px }
.branch { padding: 1px 6px; border-radius: 4px; background: var(--orca-muted); font: 11px var(--orca-font-mono, monospace); overflow-wrap: anywhere }
.plus { color: var(--success) }
.minus { color: var(--danger) }
.tabs { display: flex; gap: 4px; padding: 0 21px; border-bottom: 1px solid var(--line) }
.tabs button { display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 8px; border-bottom: 2px solid transparent; color: var(--orca-muted-foreground) }
.tabs button[aria-selected=true] { border-color: var(--orca-foreground); color: var(--orca-foreground) }
.count { padding: 1px 6px; border-radius: 99px; background: var(--orca-muted); font-size: 10px }
.count.danger { color: var(--danger); background: #f43f5e26 }
.actions { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 24px 8px }
.actions button { height: 28px; padding: 0 10px; border: 1px solid var(--line); border-radius: 6px; font-size: 12px }
.actions button:hover:enabled { background: var(--orca-muted) }
.strip { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 24px; border-bottom: 1px solid var(--line) }
.detail > .panel { flex: 1; min-height: 0; overflow: auto; padding: 16px 24px }
.panel:focus-visible { outline: 2px solid var(--orca-ring); outline-offset: -2px }
.panel > * { max-width: 960px }
.panel > .file { max-width: none }
.panel > .bone { height: 48px; margin-bottom: 12px }
.card { margin: 0 0 12px; border: 1px solid var(--line); border-radius: 8px; overflow: hidden }
.card summary { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 12px; cursor: pointer; background: color-mix(in srgb, var(--orca-muted) 25%, transparent); font: 11px var(--orca-font-mono, monospace); overflow-wrap: anywhere }
.card summary:focus-visible { outline: 2px solid var(--orca-ring); outline-offset: -2px }
.card .pill { font-family: var(--orca-font-sans, system-ui) }
.comment { padding: 10px 12px }
.comment + .comment, .diff + .comment { border-top: 1px solid var(--line) }
.by { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; color: var(--orca-muted-foreground) }
.by b { color: var(--orca-foreground); font-weight: 600 }
.markdown { margin-top: 8px; line-height: 1.55; overflow-wrap: anywhere }
.markdown > :first-child { margin-top: 0 }
.markdown > :last-child { margin-bottom: 0 }
.markdown p, .markdown ul, .markdown ol, .markdown pre, .markdown table, .markdown blockquote { margin: 0 0 10px }
.markdown h1, .markdown h2, .markdown h3, .markdown h4, .markdown h5, .markdown h6 { margin: 16px 0 8px; padding: 0; font-size: 14px; font-weight: 600 }
.markdown h1 { font-size: 17px }
.markdown h2 { font-size: 15px }
.markdown ul, .markdown ol { padding-left: 22px }
.markdown a { color: var(--orca-primary); text-decoration: underline; cursor: pointer }
.markdown a:focus-visible { outline: 2px solid var(--orca-ring) }
.markdown code, .markdown kbd { padding: 1px 4px; border-radius: 4px; background: var(--orca-muted); font: 12px var(--orca-font-mono, monospace) }
.markdown pre { padding: 10px; border-radius: 6px; background: var(--orca-muted); overflow: auto; font: 12px/1.5 var(--orca-font-mono, monospace) }
.markdown pre code { padding: 0; background: none }
.markdown blockquote { padding-left: 10px; border-left: 3px solid var(--line); color: var(--orca-muted-foreground) }
.markdown table { display: block; overflow: auto; border-collapse: collapse }
.markdown th, .markdown td { padding: 4px 8px; border: 1px solid var(--line) }
.markdown details summary { display: list-item; padding: 2px 0; background: none; font: inherit }
.markdown hr { border: 0; border-top: 1px solid var(--line) }
.check-row { display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 4px 8px; border-bottom: 1px solid var(--line); font-size: 12px }
.check-row > svg { width: 14px; height: 14px }
.check-row .name { flex: 1; min-width: 0; overflow-wrap: anywhere }
svg.success { color: var(--success) }
svg.warning { color: var(--warning) }
svg.danger { color: var(--danger) }
.diff { overflow: auto; font: 12px/1.6 var(--orca-font-mono, monospace) }
.diff > div { display: flex; min-width: max-content; white-space: pre; tab-size: 4 }
.diff i { flex: none; width: 48px; padding-right: 8px; text-align: right; font-style: normal; color: var(--orca-muted-foreground); user-select: none }
.diff .bare i { display: none }
.diff .bare { padding-left: 12px }
.diff .add { background: #10b98121 }
.diff .del { background: #f43f5e21 }
.diff .hunk, .diff .note { color: var(--orca-muted-foreground) }
.diff .hunk { background: var(--orca-muted) }
.more { padding: 6px 12px; border: 1px solid var(--line); border-radius: 6px }
.more:hover:enabled { background: var(--orca-muted) }`

const TABS = ['conversation', 'checks', 'files'] as const
type Tab = (typeof TABS)[number]
// Past these lines the files start closed: drawing them all would freeze the tab.
const OPEN_LINES = 1500

/** `next` is the page to ask for, null after the last; `lines` counts those drawn open. */
type Files = { shown: HTMLElement; footer: HTMLElement; next: number | null; lines: number; loading: boolean }

/** `back` receives the PR that was on show. */
export function createDetail(back: (pr: Pr) => void): { node: HTMLElement; show(pr: Pr): void; fail(text: string): void } {
  let pr: Pr
  let detail: PrDetail | null = null
  let files: Files | null = null
  let failure: { text: string; retry?: () => void } | null = null
  let loading = false
  let tab: Tab = 'conversation'
  /** Ends every request of the PR on show when it is left or refreshed. */
  let session = new AbortController()

  const backButton = button(tr('Back to the list'), () => { session.abort(); back(pr) }, icon('back'))
  const where = el('span')
  const refresh = button(tr('Refresh'), () => void load())
  const github = button(tr('Open in GitHub'), () => void open(prUrl()), icon('external'), tr('Open in GitHub'))
  for (const node of [backButton, refresh, github]) {
    node.className = 'external'
    node.title = node.getAttribute('aria-label')!
  }
  const watch = el('span')
  const title = el('h1')
  const facts = el('div', 'facts')
  const strip = el('div', 'strip')
  const actions = (Object.keys(ACTIONS) as Action['kind'][]).map((kind) => {
    const label = tr(ACTIONS[kind].label)
    // Whatever GitHub answered, the page may be out of date.
    return { kind, node: button(label, () => { if (detail) openAction(kind, pr, detail.commit, () => void load()) }, label) }
  })
  const banner = el('div')
  const panels = Object.fromEntries(TABS.map((name) => {
    const panel = el('div', 'panel')
    panel.id = `panel-${name}`
    panel.tabIndex = 0
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-labelledby', `tab-${name}`)
    return [name, panel]
  })) as Record<Tab, HTMLElement>
  const tabs = Object.fromEntries(TABS.map((name) => {
    const node = button('', () => select(name))
    node.removeAttribute('aria-label')
    node.id = `tab-${name}`
    node.setAttribute('role', 'tab')
    node.setAttribute('aria-controls', `panel-${name}`)
    return [name, node]
  })) as Record<Tab, HTMLButtonElement>
  const tabList = el('div', 'tabs', ...TABS.map((name) => tabs[name]))
  tabList.setAttribute('role', 'tablist')
  tabList.setAttribute('aria-label', tr('Pull request'))
  tabList.onkeydown = ({ key }) => {
    const step = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    select(TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length]!)
    tabs[tab].focus()
  }

  const node = el('section', 'detail', el('div', 'bar', backButton, where, el('span', 'grow'), watch, refresh, github),
    title, facts, el('div', 'actions', ...actions.map((action) => action.node)), tabList, strip, banner, ...TABS.map((name) => panels[name]))
  node.hidden = true

  const prUrl = () => `https://github.com/${pr.repo}/pull/${pr.number}`

  async function open(url: string) {
    try {
      await openExternal(url)
    } catch (e) {
      failure = { text: `${tr('Could not open {url}', { url })}: ${reasonOf(e)}` }
      drawFrame()
    }
  }

  function show(next: Pr) {
    pr = next
    detail = null
    watch.replaceChildren(watchControl(pr))
    for (const name of TABS) panels[name].scrollTop = 0
    select('conversation')
    void load()
    backButton.focus()
  }

  function select(name: Tab) {
    tab = name
    for (const other of TABS) {
      panels[other].hidden = other !== name
      tabs[other].setAttribute('aria-selected', String(other === name))
      tabs[other].tabIndex = other === name ? 0 : -1
    }
    // The files cost a request of their own: asked for when first looked at.
    if (name === 'files' && detail && !files) void loadFiles()
  }

  async function load() {
    session.abort()
    const mine = (session = new AbortController())
    failure = null
    files = null
    loading = true
    draw()
    try {
      const got = await orca.plugin.request('prs.detail', { repo: pr.repo, number: pr.number }, { timeoutMs: 40000, signal: mine.signal })
      if (session !== mine || mine.signal.aborted) return
      detail = got
      pr = got.pr
    } catch (e) {
      if (session !== mine || mine.signal.aborted) return
      // What is on screen stays: a failure says nothing about the PR.
      failure = { text: `${tr('Could not load the pull request')}: ${reasonOf(e)}`, retry: () => void load() }
    }
    loading = false
    draw()
    if (tab === 'files' && detail && !files) void loadFiles()
    void loadAvatars()
  }

  async function loadFiles() {
    const mine = session
    if (!files) {
      files = { shown: el('div'), footer: el('div'), next: 0, lines: 0, loading: false }
      files.shown.style.maxWidth = 'none'
      panels.files.replaceChildren(files.shown, files.footer)
    }
    const now = files
    if (now.loading || now.next === null) return
    const page = now.next
    now.loading = true
    now.footer.replaceChildren(...bones())
    try {
      const got = await orca.plugin.request('prs.files', { repo: pr.repo, number: pr.number, page }, { timeoutMs: 40000, signal: mine.signal })
      if (files !== now || mine.signal.aborted) return
      now.next = got.more ? page + 1 : null
      now.shown.append(...got.files.map((file) => {
        const size = file.patch?.split('\n').length ?? 0
        const fits = now.lines + size <= OPEN_LINES
        if (fits) now.lines += size
        return fileCard(file, fits)
      }))
      now.footer.replaceChildren(...(got.more ? [more(tr('Load more files'))] : now.shown.childElementCount ? [] : [quiet(tr('No files changed.'))]))
    } catch (e) {
      if (files !== now || mine.signal.aborted) return
      const error = errorBar(`${tr('Could not load the files')}: ${reasonOf(e)}`, () => void loadFiles())
      now.footer.replaceChildren(error)
    }
    now.loading = false
  }

  function more(label: string): HTMLElement {
    const node = button(label, () => { panels.files.focus(); void loadFiles() }, label)
    node.className = 'more'
    return node
  }

  /** Everything but the panels. */
  function drawFrame() {
    const kind = pr.state === 'open' && pr.draft ? 'draft' : pr.state
    where.textContent = `${pr.repo} · #${pr.number}`
    title.textContent = pr.title
    const state = el('span', `id ${kind}`, icon(({ open: 'pr', draft: 'draft', merged: 'merge', closed: 'closed' } as const)[kind]), tr(KINDS[kind]))
    facts.replaceChildren(state, el('b', '', pr.author ?? tr('unknown author')))
    if (detail) facts.append(el('span', 'branch', detail.base), '←', el('span', 'branch', detail.head))
    facts.append(el('span', 'plus', `+${pr.additions}`), el('span', 'minus', `-${pr.deletions}`), tr('updated '), when(pr.updatedAt))
    for (const { name, color } of pr.labels) {
      const label = el('span', 'label', name)
      label.style.setProperty('--c', `#${color}`)
      facts.append(label)
    }

    for (const { kind, node } of actions) {
      // The rest is for the worker to say, with the reason.
      node.hidden = pr.state !== 'open' && kind !== 'comment' && kind !== 'labels'
      node.disabled = !detail
    }

    strip.replaceChildren(pill(pr.checks, pr.checks.tone), pill(pr.merge, 'merge'), el('span', 'muted', pr.review))
    for (const { login, avatarUrl } of pr.reviewers) {
      const face = el('span', 'line', avatar(login, avatarUrl))
      face.title = login
      face.setAttribute('role', 'img')
      face.setAttribute('aria-label', tr('Reviewer {login}', { login }))
      strip.append(face)
    }

    const failing = detail?.checks.filter((check) => check.tone === 'danger').length ?? 0
    tabs.conversation.replaceChildren(tr('Conversation'))
    tabs.checks.replaceChildren(tr('Checks'), ...(failing ? [el('span', 'count danger', tr('{n} failing', { n: failing }))] : detail?.checks.length ? [el('span', 'count', String(detail.checks.length + detail.hiddenChecks))] : []))
    tabs.files.replaceChildren(tr('Files'), el('span', 'count', String(pr.files)))

    refresh.replaceChildren(icon(loading ? 'loading' : 'refresh'))
    banner.replaceChildren(...(failure ? [errorBar(failure.text, failure.retry)] : []))
  }

  function draw() {
    drawFrame()
    for (const name of TABS) panels[name].setAttribute('aria-busy', String(loading))
    if (!detail) {
      for (const name of TABS) panels[name].replaceChildren(...(loading ? bones() : []))
      return
    }
    // While a refresh is on its way the last answer stays.
    if (loading || failure) return
    const { description, conversation, hidden, checks, hiddenChecks } = detail
    const opening = comment(description, tr('wrote'))
    if (!description.html) opening.append(quiet(tr('No description provided.')))
    panels.conversation.replaceChildren(el('div', 'card', opening),
      ...(hidden ? [quiet(tr('{n} older comments are not shown: open the PR in GitHub to read them.', { n: hidden }))] : []), ...conversation.map(entry))
    panels.checks.replaceChildren(...checks.map(checkRow),
      ...(hiddenChecks ? [quiet(tr('{n} more checks are not shown: open the PR in GitHub to see them.', { n: hiddenChecks }))] : []),
      ...(checks.length ? [] : [quiet(tr('No checks found.'))]))
  }

  function comment(c: Comment, did: string): HTMLElement {
    const who = c.author ?? tr('unknown author')
    return el('div', 'comment', el('div', 'by', avatar(who, c.avatarUrl), el('b', '', who), `${did} `, when(c.at)),
      ...(c.html ? [safeHtml(c.html, (url) => void open(url))] : []))
  }

  function entry(e: Entry): HTMLElement {
    if (e.kind !== 'thread') return el('div', 'card', comment(e, e.kind === 'review' ? e.state : tr('commented')))
    const summary = el('summary', '', e.line ? `${e.path}:${e.line}` : e.path)
    summary.append(el('span', 'muted', `${e.author ?? tr('unknown author')}${e.replies.length ? ` +${e.replies.length}` : ''}`))
    if (e.resolved) summary.append(pill({ label: tr('Resolved'), tone: 'success' }, 'success'))
    if (e.outdated) summary.append(pill({ label: tr('Outdated'), tone: 'neutral' }, 'neutral'))
    const card = el('details', 'card', summary, ...(e.hunk ? [diff(e.hunk, true)] : []), ...[e, ...e.replies].map((c) => comment(c, tr('commented')))) as HTMLDetailsElement
    card.open = !e.resolved
    return card
  }

  function checkRow(check: Check): HTMLElement {
    const mark = icon(check.tone)
    mark.classList.add(check.tone)
    const row = el('div', 'check-row', mark, el('span', 'name', check.workflow ? `${check.workflow} / ${check.name}` : check.name),
      el('span', 'muted', check.seconds === null ? check.label : `${check.label} · ${duration(check.seconds)}`))
    const { url } = check
    if (url && /^https?:\/\//i.test(url)) {
      const link = button(tr('Open {name}', { name: check.name }), () => void open(url), icon('external'))
      link.className = 'external'
      link.title = url
      row.append(link)
    }
    return row
  }

  function fail(text: string) {
    failure = { text }
    drawFrame()
  }

  return { node, show, fail }
}

function when(iso: string): HTMLElement {
  const node = el('span', '', ago(iso))
  node.dataset.iso = iso
  node.title = new Date(iso).toLocaleString(orca.locale)
  return node
}

function duration(seconds: number): string {
  const s = Math.round(seconds)
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

function errorBar(text: string, retry?: () => void): HTMLElement {
  const node = el('div', 'error', el('span', '', text), ...(retry ? [button(tr('Retry'), retry, tr('Retry'))] : []))
  node.setAttribute('role', 'alert')
  return node
}

const quiet = (text: string) => el('p', 'muted', text)
const bones = () => [1, 2, 3].map(() => el('div', 'bone'))

function fileCard(file: PrFile, open: boolean): HTMLElement {
  const card = el('details', 'card file', el('summary', '',
    el('span', '', file.oldPath ? `${file.oldPath} → ${file.path}` : file.path), el('span', 'muted', tr(file.status as Text)),
    el('span', 'plus', `+${file.additions}`), el('span', 'minus', `-${file.deletions}`))) as HTMLDetailsElement
  // Drawn when first opened; `open` fires it too.
  card.addEventListener('toggle', () => {
    if (card.open && card.childElementCount === 1) card.append(file.patch ? diff(file.patch) : el('div', 'comment muted', tr('No diff to show: the file is binary, only renamed, or too large.')))
  })
  card.open = open
  return card
}

function diff(patch: string, bare = false): HTMLElement {
  const node = el('div', 'diff', ...diffLines(patch).map((line) =>
    el('div', bare ? `${line.kind} bare` : line.kind, el('i', '', String(line.old ?? '')), el('i', '', String(line.new ?? '')), line.text)))
  node.tabIndex = 0
  return node
}
