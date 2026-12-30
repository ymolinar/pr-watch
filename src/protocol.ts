// The board <-> worker contract, declared once: src/board.ts and src/worker.ts both read it.

export type Tone = 'neutral' | 'success' | 'warning' | 'danger'
/** A state pill, worded as Orca's Tasks view words it. */
export type Pill = { label: string; tone: Tone }

/** Commits of the base branch that a PR lacks, and its own that the base lacks. */
export type Distance = { behind: number; ahead: number }

/** One row of the list. Its texts are written by other people. */
export type Pr = {
  /** `owner/name`. */
  repo: string
  number: number
  title: string
  /** Null when the account was deleted. */
  author: string | null
  /** Null when it comes from a fork: a branch of the repository may have the same name. */
  branch: string | null
  state: 'open' | 'merged' | 'closed'
  draft: boolean
  /** ISO 8601. */
  updatedAt: string
  files: number
  additions: number
  deletions: number
  /** `color` is six hex digits, without `#`. */
  labels: { name: string; color: string }[]
  /** Those asked and still to answer first, then those who reviewed. */
  reviewers: { login: string; avatarUrl: string }[]
  /** The review state in words. */
  review: string
  checks: Pill
  merge: Pill
  /** Null when not asked, as in `prs.list`, or when GitHub cannot compare. */
  distance: Distance | null
}

export type Comment = {
  /** Null when the account was deleted. */
  author: string | null
  avatarUrl: string | null
  /** ISO 8601. */
  at: string
  /** GitHub's rendering of the Markdown. Draw it with `safeHtml`, never `innerHTML`. */
  html: string
}

export type Entry = Comment & (
  | { kind: 'comment' }
  /** `state` in words. */
  | { kind: 'review'; state: string }
  /** The first comment of a thread on the code. `hunk`: the last lines of the diff it is about. */
  | { kind: 'thread'; path: string; line: number | null; resolved: boolean; outdated: boolean; hunk: string; replies: Comment[] }
)

export type Check = Pill & {
  name: string
  workflow: string | null
  /** Written by whoever reports the check. */
  url: string | null
  /** Null until it ends. */
  seconds: number | null
}

export type PrDetail = {
  pr: Pr
  description: Comment
  base: string
  /** `owner:branch` when it comes from a fork. */
  head: string
  /** The commit all this is about. */
  commit: string
  /** The oldest first. */
  conversation: Entry[]
  /** Comments and reviews left out: GitHub has more than one answer can carry. */
  hidden: number
  /** Failures first. */
  checks: Check[]
  hiddenChecks: number
}

export type PrFile = {
  path: string
  /** Before a rename. */
  oldPath: string | null
  status: string
  additions: number
  deletions: number
  /** Null when it is binary, only renamed, or too large. */
  patch: string | null
}

/** A watched PR. */
export type Watched = {
  repo: string
  number: number
  /** Its own interval; null follows the general one. */
  seconds: number | null
  /** ISO 8601; null before the first check. */
  checkedAt: string | null
  /** When the next check is due, ISO 8601; null while one is under way. */
  next: string | null
  /** Why the last check failed. */
  error: string | null
}

/** `seconds` is the general interval, from the plugin's settings. */
export type WatchState = { seconds: number; watches: Watched[] }

/** What the person reads before saying yes to a rebase. */
export type RebaseCheck = {
  /** Why it cannot be done; null when it can. */
  blocked: string | null
  branch: string
  base: string
  /** The commit the branch is at. */
  head: string
  /** Commits of the base it lacks. */
  behind: number
  /** Where the branch was before the last rebase made here. */
  previous: { commit: string; at: string } | null
}

export type Rebased = {
  before: string
  /** Null while GitHub does not show it. */
  after: string | null
  /** What to be careful with. */
  note: string | null
  /** Shell commands that bring each local copy of the branch up to date. */
  update: string[]
}

/** What the page of a PR can do in GitHub. `head` is the commit the person saw. */
export type Action =
  | { kind: 'comment'; body: string }
  | { kind: 'approve'; body: string; head: string }
  | { kind: 'merge'; method: 'merge' | 'squash' | 'rebase'; head: string }
  | { kind: 'close' }
  | { kind: 'labels'; add: string[]; remove: string[] }
  | { kind: 'reviewers'; add: string[]; remove: string[] }

export type ActionCheck = {
  /** Why each cannot be done; null when it can. */
  blocked: Record<Exclude<Action['kind'], 'comment'>, string | null>
  head: string
  branch: string
  base: string
  /** Those the repository allows, its usual one first. */
  methods: Extract<Action, { kind: 'merge' }>['method'][]
  /** It can be merged, with checks that did not pass. */
  unstable: boolean
  /** Whether the repository deletes the branch once merged. */
  deletesBranch: boolean
  labels: { name: string; on: boolean }[]
  moreLabels: boolean
  /** People only: neither teams nor bots. */
  reviewers: { login: string; on: boolean }[]
  moreReviewers: boolean
}

declare module 'orca' {
  interface PluginRequests {
    /** The GitHub repositories (`owner/name`) of the projects open in Orca. */
    'repos.list': { output: string[] }
    /** A page (from 0) of the PRs of `repos` that match `query`, in GitHub's search syntax; the newest first
     *  unless it says otherwise. Rejects with the reason when `gh` fails. */
    'prs.list': { input: { page: number; repos: string[]; query: string }; output: { prs: Pr[]; pages: number } }
    /** How far each PR is from its base, in the order asked: at most a page of them. Apart from the list, which GitHub's search answers without it. */
    'prs.distance': { input: { prs: { repo: string; number: number }[] }; output: (Distance | null)[] }
    /** A PR and all that its page shows, except the files. */
    'prs.detail': { input: { repo: string; number: number }; output: PrDetail }
    /** A page (from 0) of the files a PR changes. */
    'prs.files': { input: { repo: string; number: number; page: number }; output: { files: PrFile[]; more: boolean } }
    /** What the filters suggest: at most 100 people and 100 labels of each repository. */
    'filters.options': { input: { repos: string[] }; output: { users: string[]; labels: string[] } }
    /** GitHub avatars as `data:` URLs, by the URL asked for: the board has no network. Failed ones are left out. */
    avatars: { input: { urls: string[] }; output: Record<string, string> }
    /** Orca's language, a BCP 47 tag: Orca tells it to the board only. The worker saves it, for its notifications and the status bar. */
    'locale.set': { input: { locale: string } }
    'watch.list': { output: WatchState }
    /** These three answer once it is saved; `watch.changed` brings the new state. */
    'watch.start': { input: { repo: string; number: number } }
    'watch.stop': { input: { repo: string; number: number } }
    /** From 15 to 3600; null goes back to the general interval. */
    'watch.interval': { input: { repo: string; number: number; seconds: number | null } }
    /** Whether Orca has a worktree for the PR: linked to it, or on its branch. */
    'worktree.has': { input: { repo: string; number: number; branch: string | null }; output: boolean }
    /** Shows that worktree in Orca. */
    'worktree.open': { input: { repo: string; number: number; branch: string | null } }
    /** Whether a PR can be rebased. It changes nothing. */
    'rebase.check': { input: { repo: string; number: number }; output: RebaseCheck }
    /** Rewrites the remote branch, after checking it all again. Refused unless it is still at `head`. Closing the board does not stop it. */
    'rebase.run': { input: { repo: string; number: number; head: string }; output: Rebased }
    /** What can be done to a PR, and what there is to choose from. It changes nothing. */
    'action.check': { input: { repo: string; number: number }; output: ActionCheck }
    /** Writes in GitHub, after checking it again. Closing the board does not stop it. */
    'action.run': { input: { repo: string; number: number; action: Action } }
  }
  interface PluginPanelEvents {
    'watch.changed': WatchState
    /** What GitHub just answered about a watched PR. */
    'watch.checked': Pr
  }
}
