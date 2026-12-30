// The dialogs of the actions in the page of a PR. The worker decides whether each can be done.
import { code, facts, openDialog, waiting } from './dialog'
import { button, el, reasonOf } from './dom'
import { tr, type Text } from './i18n'
import type { Action, ActionCheck, Pr } from './protocol'

type Kind = Action['kind']
/** Its button, the title of its dialog, and the button that does it. */
export const ACTIONS: Record<Kind, { label: Text; title: Text; go: Text }> = {
  comment: { label: 'Comment…', title: 'Comment on #{number}', go: 'Comment' },
  approve: { label: 'Approve…', title: 'Approve #{number}', go: 'Approve' },
  reviewers: { label: 'Reviewers…', title: 'Reviewers of #{number}', go: 'Save' },
  labels: { label: 'Labels…', title: 'Labels of #{number}', go: 'Save' },
  merge: { label: 'Merge…', title: 'Merge #{number}', go: 'Merge' },
  close: { label: 'Close…', title: 'Close #{number}', go: 'Close pull request' }
}
const METHODS = { merge: 'Create a merge commit', squash: 'Squash and merge', rebase: 'Rebase and merge' } as const

/** `commit` is the one on the page. `tried` runs once the dialog closes, if GitHub was asked for something. */
export function openAction(kind: Kind, { repo, number, title }: Pr, commit: string, tried: () => void): void {
  const words = ACTIONS[kind]
  const dialog = openDialog(tr(words.title, { number }))
  let asked = false
  dialog.signal.addEventListener('abort', () => { if (asked) tried() })
  const what = facts([tr('Repository'), repo], [tr('Pull request'), `#${number} ${title}`])

  /** `read` gives the action, or null when there is nothing to do yet. */
  function form(content: HTMLElement[], read: () => Action | null, first?: HTMLElement) {
    const go = button(tr(words.go), () => void run(), tr(words.go))
    go.className = 'go'
    const sync = () => { go.disabled = !read() }
    for (const node of content) node.oninput = sync
    const show = (...error: Node[]) => {
      dialog.draw([...error, ...content], dialog.closeButton(tr('Cancel')), go)
      sync()
      first?.focus()
    }
    async function run() {
      const action = read()
      if (!action || dialog.busy) return
      dialog.busy = asked = true
      dialog.draw([waiting(tr('Asking GitHub…'))])
      try {
        await orca.plugin.request('action.run', { repo, number, action }, { timeoutMs: 120000 })
        dialog.close()
      } catch (e) {
        dialog.busy = false
        // What was typed or chosen stays.
        show(el('p', 'danger', (e as { code?: string }).code === 'timeout'
          ? tr('There was no answer in time, and it may have been done. Look at the pull request in GitHub before trying again.') : reasonOf(e)))
      }
    }
    show()
  }

  function textField(label: string): HTMLTextAreaElement {
    const text = el('textarea') as HTMLTextAreaElement
    text.maxLength = 60000
    text.setAttribute('aria-label', label)
    text.placeholder = label
    dialog.keep = () => !!text.value.trim()
    return text
  }

  async function check() {
    dialog.draw([waiting(tr('Checking the pull request…'))], dialog.closeButton(tr('Cancel')))
    try {
      const found = await orca.plugin.request('action.check', { repo, number }, { timeoutMs: 40000, signal: dialog.signal })
      if (!dialog.signal.aborted) drawCheck(found)
    } catch (e) {
      if (dialog.signal.aborted) return
      dialog.draw([el('p', 'danger', tr('Could not check it: {reason}', { reason: reasonOf(e) }))], dialog.closeButton(tr('Close')), button(tr('Retry'), () => void check(), tr('Retry')))
    }
  }

  function drawCheck(found: ActionCheck) {
    if (kind === 'comment') return
    const blocked = found.blocked[kind]
      ?? ((kind === 'approve' || kind === 'merge') && found.head !== commit ? tr('The branch changed since you loaded this page: refresh and look at it again.') : null)
    if (blocked) return dialog.draw([what, el('p', 'warning', blocked)], dialog.closeButton(tr('Close')))
    if (kind === 'approve') {
      const text = textField(tr('Comment (optional)'))
      return form([what, facts([tr('Commit'), code(commit)]), el('div', 'field', text)], () => ({ kind, body: text.value, head: commit }))
    }
    if (kind === 'close') return form([what, el('p', 'warning', tr('It closes without merging. It can be reopened in GitHub.'))], () => ({ kind }))
    if (kind === 'merge') {
      const method = el('select', '', ...found.methods.map((name) => {
        const option = el('option', '', tr(METHODS[name])) as HTMLOptionElement
        option.value = name
        return option
      })) as HTMLSelectElement
      return form([what, facts([tr('Branch'), code(found.branch)], [tr('Into'), code(found.base)], [tr('Commit'), code(commit)]),
        el('label', 'field', tr('How'), method),
        ...(found.unstable ? [el('p', 'warning', tr('Some checks have not passed.'))] : []),
        el('p', 'warning', [tr('This cannot be undone.'), ...(found.deletesBranch ? [tr('The repository deletes the branch in GitHub afterwards.')] : [])].join(' '))],
      () => ({ kind, method: method.value as ActionCheck['methods'][number], head: commit }))
    }
    const all = kind === 'labels' ? found.labels : found.reviewers.map(({ login, on }) => ({ name: login, on }))
    const inputs = all.map(({ name, on }) => {
      const input = el('input') as HTMLInputElement
      input.type = 'checkbox'
      input.checked = on
      return { name, on, input }
    })
    const more = kind === 'labels' ? found.moreLabels : found.moreReviewers
    form([what,
      ...(all.length ? [el('p', 'muted', kind === 'labels' ? tr('Labels:') : tr('Asked to review:'))] : [el('p', 'muted', tr('There is nothing to choose from.'))]),
      el('div', 'choices', ...inputs.map(({ name, input }) => el('label', '', input, name))),
      ...(kind === 'reviewers' ? [el('p', 'muted', tr('Teams and bots are not listed, and stay as they are.'))] : []),
      ...(more ? [el('p', 'muted', tr('Only the first 100 are listed: use GitHub for the rest.'))] : [])
    ], () => {
      const add = inputs.filter(({ on, input }) => input.checked && !on).map(({ name }) => name)
      const remove = inputs.filter(({ on, input }) => !input.checked && on).map(({ name }) => name)
      return add.length + remove.length ? { kind, add, remove } : null
    }, inputs[0]?.input)
  }

  if (kind !== 'comment') return void check()
  const text = textField(tr('Comment, in Markdown'))
  form([what, el('div', 'field', text)], () => (text.value.trim() ? { kind, body: text.value } : null), text)
}
