// The dialog that asks before rebasing a PR, and tells how it went. The worker decides whether it can be done.
import { code, facts, openDialog, waiting } from './dialog'
import { ago, button, el, reasonOf } from './dom'
import { plural, tr } from './i18n'
import type { Pr, Rebased, RebaseCheck } from './protocol'

export function openRebase({ repo, number, title }: Pr): void {
  const dialog = openDialog(tr('Rebase #{number}', { number }))
  const { draw, closeButton } = dialog

  async function check() {
    draw([waiting(tr('Checking the pull request and your local copies…'))], closeButton(tr('Cancel')))
    try {
      const found = await orca.plugin.request('rebase.check', { repo, number }, { timeoutMs: 60000, signal: dialog.signal })
      if (!dialog.signal.aborted) drawCheck(found)
    } catch (e) {
      if (dialog.signal.aborted) return
      draw([el('p', 'danger', tr('Could not check it: {reason}', { reason: reasonOf(e) }))], closeButton(tr('Close')), button(tr('Retry'), () => void check(), tr('Retry')))
    }
  }

  function drawCheck({ blocked, branch, base, head, behind, previous }: RebaseCheck) {
    const before: [string, Node][] = previous ? [[tr('Before the last rebase'), el('span', '', code(previous.commit), ` (${ago(previous.at)})`)]] : []
    const what = facts([tr('Repository'), repo], [tr('Pull request'), `#${number} ${title}`], [tr('Branch'), code(branch)], [tr('Base'), code(base)],
      [tr('Commit'), code(head)], ...before)
    if (blocked) return draw([what, el('p', 'warning', blocked)], closeButton(tr('Close')))
    const go = button(tr('Rebase {branch}', { branch }), () => void run(head), tr('Rebase the remote branch'))
    go.className = 'go'
    draw([what, el('p', '', plural(behind, 'It lacks 1 commit of {base}.', 'It lacks {n} commits of {base}.', { base })),
      el('p', 'warning', tr('This rewrites the remote branch in GitHub and runs its checks again. Your local branch is not touched: you will have to update it afterwards.'))],
    closeButton(tr('Cancel')), go)
  }

  async function run(head: string) {
    dialog.busy = true
    draw([waiting(tr('Rebasing in GitHub… It may take a couple of minutes.'))])
    try {
      const done = await orca.plugin.request('rebase.run', { repo, number, head }, { timeoutMs: 120000 })
      drawDone(done)
    } catch (e) {
      const text = (e as { code?: string }).code === 'timeout'
        ? tr('There was no answer in time, and the branch may have changed. Look at the pull request in GitHub before trying again.')
        : tr('Not rebased: {reason}', { reason: reasonOf(e) })
      draw([el('p', 'danger', text), el('p', 'muted', tr('The branch was at'), ' ', code(head))], closeButton(tr('Close')))
    }
    dialog.busy = false
  }

  function drawDone({ before, after, note, update }: Rebased) {
    draw([
      el('p', '', after ? tr('The remote branch was rebased.') : tr('The rebase was asked for.')),
      ...(note ? [el('p', 'warning', note)] : []),
      facts([tr('Commit before'), code(before)], [tr('Commit now'), after ? code(after) : tr('not visible yet')]),
      ...(update.length ? [el('p', '', tr('To update your local branch, run in a terminal:')), ...update.map((line) => el('pre', '', line))] : [])
    ], closeButton(tr('Close')))
  }

  void check()
}
