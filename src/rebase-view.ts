// The dialog that asks before rebasing a PR, and tells how it went. The worker decides whether it can be done.
import { code, facts, openDialog, waiting } from './dialog'
import { ago, button, el, reasonOf } from './dom'
import type { Pr, Rebased, RebaseCheck } from './protocol'

export function openRebase({ repo, number, title }: Pr): void {
  const dialog = openDialog(`Rebase #${number}`)
  const { draw, closeButton } = dialog

  async function check() {
    draw([waiting('Checking the pull request and your local copies…')], closeButton('Cancel'))
    try {
      const found = await orca.plugin.request('rebase.check', { repo, number }, { timeoutMs: 60000, signal: dialog.signal })
      if (!dialog.signal.aborted) drawCheck(found)
    } catch (e) {
      if (dialog.signal.aborted) return
      draw([el('p', 'danger', `Could not check it: ${reasonOf(e)}`)], closeButton('Close'), button('Retry', () => void check(), 'Retry'))
    }
  }

  function drawCheck({ blocked, branch, base, head, behind, previous }: RebaseCheck) {
    const before: [string, Node][] = previous ? [['Before the last rebase', el('span', '', code(previous.commit), ` (${ago(previous.at)})`)]] : []
    const what = facts(['Repository', repo], ['Pull request', `#${number} ${title}`], ['Branch', code(branch)], ['Base', code(base)],
      ['Commit', code(head)], ...before)
    if (blocked) return draw([what, el('p', 'warning', blocked)], closeButton('Close'))
    const go = button(`Rebase ${branch}`, () => void run(head), 'Rebase the remote branch')
    go.className = 'go'
    draw([what, el('p', '', `It lacks ${behind} ${behind === 1 ? 'commit' : 'commits'} of ${base}.`),
      el('p', 'warning', 'This rewrites the remote branch in GitHub and runs its checks again. Your local branch is not touched: you will have to update it afterwards.')],
    closeButton('Cancel'), go)
  }

  async function run(head: string) {
    dialog.busy = true
    draw([waiting('Rebasing in GitHub… It may take a couple of minutes.')])
    try {
      const done = await orca.plugin.request('rebase.run', { repo, number, head }, { timeoutMs: 120000 })
      drawDone(done)
    } catch (e) {
      const text = (e as { code?: string }).code === 'timeout'
        ? 'There was no answer in time, and the branch may have changed. Look at the pull request in GitHub before trying again.'
        : `Not rebased: ${reasonOf(e)}`
      draw([el('p', 'danger', text), el('p', 'muted', 'The branch was at ', code(head))], closeButton('Close'))
    }
    dialog.busy = false
  }

  function drawDone({ before, after, note, update }: Rebased) {
    draw([
      el('p', '', after ? 'The remote branch was rebased.' : 'The rebase was asked for.'),
      ...(note ? [el('p', 'warning', note)] : []),
      facts(['Commit before', code(before)], ['Commit now', after ? code(after) : 'not visible yet']),
      ...(update.length ? [el('p', '', 'To update your local branch, run in a terminal:'), ...update.map((line) => el('pre', '', line))] : [])
    ], closeButton('Close'))
  }

  void check()
}
