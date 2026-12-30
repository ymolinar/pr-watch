# PR Watch

![PR Watch: a list of pull requests, and a notification that one was approved and its checks passed](assets/cover.png)

An [Orca](https://github.com/stablyai/orca) plugin to follow your GitHub pull requests without leaving the editor. It lists the PRs of
the projects open in Orca, watches those you choose, tells you when something happens to them, and lets you review, rebase and
merge them.

The pictures below show the plugin's real screens with invented data.

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Install](#install)
- [Open the board](#open-the-board)
- [Use it](#use-it): [list](#the-list) · [page of a PR](#the-page-of-a-pr) · [watching](#watching) · [notifications](#notifications) · [rebase](#rebase) · [worktree](#go-to-worktree)
- [Settings](#settings)
- [Safety and privacy](#safety-and-privacy)
- [Limits](#limits)
- [If something fails](#if-something-fails)
- [Develop](#develop)

## What it does

| | |
|---|---|
| **List** | The PRs of your Orca projects, with commits behind and ahead of the base branch, reviewers, checks and merge state, and filters in GitHub's search syntax |
| **Page of a PR** | Conversation, checks and changed files with their diff |
| **Actions** | Comment, approve, choose reviewers and labels, merge and close |
| **Watching** | Checks the PRs you choose every so often, also after restarting Orca, and sums them up in the status bar |
| **Notifications** | Reviews, comments, commits, checks, conflicts and more, in one desktop notification per check |
| **Rebase** | Has GitHub rebase the remote branch of your PR, after checking that no local work is left behind |
| **Worktree** | Goes to the Orca worktree of a PR |

## Requirements

- Orca 1.4.248 or later, desktop.
- The [GitHub CLI](https://cli.github.com) (`gh`), signed in: `gh auth login`.
- At least one project with a GitHub remote open in Orca.
- Optional, on macOS: [terminal-notifier](https://github.com/julienXX/terminal-notifier) (`brew install terminal-notifier`), so that a
  click on a notification brings Orca forward. See [Notifications](#notifications).

`gh`, `git`, `orca` and `terminal-notifier` are looked for in `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin` and `/bin`.

## Install

### From GitHub

```sh
orca plugin install ymolinar/pr-watch
```

The first time it installs nothing: Orca lists the access the plugin asks for and prints a fingerprint. If you agree, repeat it:

```sh
orca plugin install ymolinar/pr-watch --approve <fingerprint>
```

Orca installs the newest version tag or, while there is none, the default branch.

Later, `orca plugin update ymolinar.pr-watch` updates it (a new version needs approval again) and `orca plugin uninstall ymolinar.pr-watch` removes it with its saved data.

### From a folder, to develop it

```sh
git clone https://github.com/ymolinar/pr-watch.git
cd pr-watch
orca plugin dev load .     # prints the fingerprint; repeat it with --approve <fingerprint>
```

Loaded this way its id is `local.pr-watch`, not `ymolinar.pr-watch`. Do not keep both: each would watch and notify on its own.

## Open the board

The board is an editor for `.prwatch` files: open any file with that extension in Orca. What it contains does not matter. This
repository has one, `board/prs.prwatch`; if you installed the plugin from GitHub, create your own:

```sh
echo "PR Watch" > prs.prwatch
orca plugin open ymolinar.pr-watch --editor ./prs.prwatch
```

From a folder, in the repository:

```sh
orca plugin open local.pr-watch --editor ./board/prs.prwatch
```

## Use it

### The list

![The list: projects, state and people filters, a search box, and a row for each pull request](docs/screenshots/list.png)

It starts with your own open PRs, 25 per page, the newest first. Each open one tells how many commits it is behind and ahead of its base
branch in GitHub; that arrives a moment after the list.

- **Projects**: all those of GitHub open in Orca, or only some.
- **State** (Open, Merged, Closed, All) and **people** (Everyone, Mine, Reviewing).
- **Filters**: author, assignee, review requested from, reviewed by, labels, and drafts only.
- **Search**: any text in [GitHub's syntax](https://docs.github.com/search-github/searching-on-github/searching-issues-and-pull-requests).
  The buttons above write in it. Add `sort:updated-desc`, for example, to change the order.

Your choice is remembered. Click a row to open the page of the PR, or use the icons at its end to copy its URL or open it in GitHub.
**Copy URL** is also in the menu beside Start/Stop.

### The page of a PR

![The page of a pull request: its actions, and the conversation with a thread on the code and an approval](docs/screenshots/detail.png)

- **Conversation**: the description, comments, reviews, and threads on the code with the lines they are about.
- **Checks**: the failed ones first, with how long each took and a link to it.
- **Files**: every changed file with its diff.

![The Checks tab: two failed checks first, then those that passed](docs/screenshots/checks.png)

![The Files tab, with the diff of two files](docs/screenshots/files.png)

The buttons at the top write in GitHub. Each opens a dialog, and nothing is sent until you press its button:

| Button | What to know |
|---|---|
| **Comment…** | In Markdown |
| **Approve…** | With an optional comment. GitHub does not let you approve your own PR |
| **Reviewers…** | People only, not teams or bots |
| **Labels…** | Adds and removes those of the repository |
| **Merge…** | Merge commit, squash or rebase: those the repository allows. Only what GitHub calls ready, never over the rules of the branch, even for an administrator |
| **Close…** | Closes without merging. It can be reopened in GitHub |

Approving and merging are for the commit on the page: if someone pushed meanwhile, they are refused.

### Watching

![The menu of a watched pull request: when it was checked, its interval, Rebase and Go to worktree](docs/screenshots/menu.png)

**Start** watches an open PR and **Stop** ends it. The arrow beside it opens a menu where you can give that PR an interval of its own.

- Below the button, a countdown to the next check, or "Checking…" while it is under way.
- Each check brings the row of the PR up to date.
- What you watch is saved: it goes on after restarting Orca. A PR that is merged or closed stops being watched.
- The status bar shows how many PRs are watched, how many have failing checks, and how many could not be read. Hover over it to see each one.
- When a check fails to reach GitHub, the button turns yellow and the wait doubles, up to 15 minutes or the PR's interval if longer.

### Notifications

A watched PR notifies once per check, with everything new since the one before:

- approved, changes requested, or another review, Copilot's too
- new comments, also on the code
- a review requested, from you or from someone else
- new commits
- checks passed or failed
- conflicts with the base branch, or falling behind it
- merged or closed

Your own comments and reviews do not notify, and neither does the first check. What happened while Orca was closed is notified when it opens.

With `terminal-notifier`, a click brings Orca forward and opens the board, and the notifications follow its settings in macOS, not
Orca's. Without it Orca shows them, and a click opens nothing.

### Rebase

![The rebase dialog: repository, branch, base and commit, how far behind it is, and a warning that the remote branch is rewritten](docs/screenshots/rebase.png)

**Rebase…**, in the menu beside Start/Stop, has GitHub rebase the remote branch of the PR on its base. It shows what it will do and asks first.

It is only for your own open PRs that are behind and have no conflicts. It is refused when:

- the branch is the repository's default one, or comes from a fork;
- a local copy of the branch, in the projects open in Orca, has uncommitted changes or commits not pushed;
- someone pushes meanwhile.

Your local branch is not touched: at the end you get the commands to update it. The commit before the rebase is saved, and shown the next
time you open the dialog.

### Go to worktree

In the same menu. It shows the worktree of the PR in Orca: the one linked to it or, if there is none, the one on its branch. For a PR from
a fork, only a linked one. Without a worktree the button is not there.

## Settings

In the plugin's settings in Orca:

| Setting | Default | Values |
|---|---|---|
| **Check interval (seconds)** | 120 | 15 to 3600 |

It applies to every watched PR without an interval of its own.

**Language**: the plugin follows Orca's, in Spanish or English (any other language shows English). After changing it in Orca, open the board
again: notifications and the status bar follow the board. What `gh` and GitHub answer, and the plugin's own settings in Orca, stay in English.

## Safety and privacy

- The plugin never reads or stores GitHub tokens: everything goes through your `gh` session.
- It writes in GitHub only after you confirm it in a dialog. Each request is checked just before, sent once and never retried. When it is
  not known how it ended, the dialog says so.
- What other people write is shown without running any of their HTML. Pictures in comments show as links.
- It saves, in its own storage in Orca, your filters, the watched PRs with what was last seen of each, and the commits before each rebase.
- It runs as a trusted plugin: its own process, with your user's access to the machine.

## Limits

- It only works while Orca is open.
- The list and the page of a PR do not refresh by themselves, except the rows of watched PRs: use the refresh button.
- Only github.com.
- Reviewers and labels: the first 100 of the repository.
- In a very long PR the oldest comments are left out, and the page says how many. A diff that is too large is not shown.
- It cannot request changes, reopen a PR, or use auto-merge or a merge queue.

## If something fails

| What you see | What to do |
|---|---|
| "No GitHub projects in Orca" | Open in Orca a project with a GitHub remote, and refresh |
| GitHub does not answer, or an error about signing in | Look at `gh auth status`. Each request is cut at 30 s: press **Retry** |
| No notifications | Look at the settings of notifications of Orca and of the system. The log says when one was not shown |
| It stopped checking after `orca plugin restart` | Open the board: it starts again with the first request |

The log: `orca plugin logs ymolinar.pr-watch`, or `local.pr-watch` from a folder.

## Develop

There is no build step: Orca transpiles the TypeScript when it loads it. In VS Code: *Terminal > Run Task*, or *Run Test Task* for the tests.

```sh
orca plugin types .        # typings into .orca/ (gitignored): run it once after cloning
orca plugin validate .
orca plugin check .        # loads every file the board needs
orca plugin test .
orca plugin dev watch .    # loads this folder into Orca, prints logs, reloads; Ctrl-C unloads it
```

- **Branches**: every change goes to `dev` through a PR. `main` only takes releases, from `dev`.
  For now, contributions from outside are not open.
- **Web page**: `docs/index.html`, for GitHub Pages. It shares its screenshots with this README.

The layout follows Orca's Tasks view (MIT), and the icons are [Lucide](https://lucide.dev)'s (ISC).
