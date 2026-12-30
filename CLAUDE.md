# CLAUDE.md

Guidance for Claude Code in this repository: an Orca plugin (trusted-worker, `pluginApi: 1`) that watches GitHub PRs.

## Commands

No build step and no `package.json`: Orca transpiles the TS when it loads it. Everything goes through the `orca` CLI.

```sh
orca plugin types .        # typings into .orca/
orca plugin validate .
orca plugin check .
orca plugin test .         # runs src/*.test.ts with the orca/testing harness
orca plugin dev watch .    # load into Orca, stream logs, hot reload; needs --approve <fingerprint>
```

`.orca/` (gitignored) holds generated typings. Read them for the plugin API; don't edit them.

## Architecture

- `orca-plugin.json`: manifest. Ids used in code must match it. A new capability needs an entry there.
- `src/worker.ts`: the backend, and the only side that runs `gh` and the `orca` CLI. `deps` is the swappable I/O seam for tests.
  The worker has no login-shell PATH, so `PATH` is set explicitly.
- `src/prs.ts`: the GraphQL query and what a row shows (checks, merge, reviewers), with the rules of Orca's Tasks view.
- `src/detail.ts`: the queries behind the page of one PR. Orca refuses answers over 1 MiB: what does not fit is left out and counted.
- `src/watch.ts`: the watched PRs: one timer, three `gh` at a time, backoff, storage and the status bar item, which also keeps the worker alive.
- `src/watch-view.ts`: the Start/Stop button and its menu, the same in the list and in the page of a PR.
- `src/news.ts`: the query of a check, what is saved of it, and what is new since the one before: the lines of its notification.
  It is shown with `terminal-notifier`, whose click opens the board, or by Orca when that fails. Its `-execute` is a shell line:
  never put text from GitHub in it.
- `src/actions.ts`: comment, approve, merge, close, reviewers and labels: what blocks each, and the request. With `rebase.ts`, the only code that writes to GitHub.
- `src/actions-view.ts`: their dialogs. `src/dialog.ts`: the dialog they share with the rebase.
- `src/rebase.ts`: what blocks a rebase, the request, and the look at how it ended.
- `src/rebase-view.ts`: the dialog that asks before it and tells the result.
- `src/query.ts`: the filters. The search text is their only state; the toolbar reads and rewrites its terms.
- `src/board.ts`: the view, a custom editor for `.prwatch` files in a sandboxed frame. It gets data only through
  `orca.plugin.request`. The file is just the way to open a wide tab; its content is not used.
- `src/detail-view.ts`: the page of one PR, drawn over the list. `src/dom.ts`: the pieces both views share.
- `src/safe-html.ts`: the only way to draw GitHub's rendered Markdown: rebuilds it from an allow-list of elements, without attributes.
- `src/protocol.ts`: the typed board <-> worker contract. Change it first when adding a message.

## Rules

- `gh` gets an argument list through `execFile`, never a shell line. Never read or store GitHub tokens.
- PR titles, authors and labels are written by other people: draw them with `textContent`, never `innerHTML`.
- Validate in the worker whatever the board sends (repo `owner/name`, PR number) before passing it to `gh`.
- Rebase rewrites a remote branch: only the user's own PRs, only after an explicit confirmation in the board.
  The commit before is saved first, and a write is never retried.
- Any other write goes through `src/actions.ts`: checked just before, sent once, never retried. Approve and merge carry the commit
  the person saw, and merge never goes over the rules of the branch.
- Never patch Orca's app bundle.
