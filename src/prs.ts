// What GitHub answers -> what a row shows. The rules are those of Orca's Tasks view (1.4.326, MIT).
import { tr } from './i18n'
import type { Distance, Pill, Pr } from './protocol'
import { searchOf } from './query'

export const PAGE_SIZE = 25
// GitHub search answers at most 1000 results.
export const MAX_PAGES = 1000 / PAGE_SIZE

/** What `toPr` reads. */
export const prFields = (labels: number) => `
      number title state isDraft updatedAt changedFiles additions deletions mergeable mergeStateStatus reviewDecision
      repository { nameWithOwner }
      author { login } headRefName isCrossRepository
      labels(first: ${labels}) { nodes { name color } }
      reviewRequests(first: 20) { nodes { requestedReviewer {
        ... on User { login avatarUrl(size: 40) } ... on Bot { login avatarUrl(size: 40) }
        ... on Mannequin { login avatarUrl(size: 40) } ... on Team { name avatarUrl(size: 40) }
      } } }
      latestReviews(first: 20) { nodes { author { login avatarUrl(size: 40) } } }
      commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 1) {
        totalCount checkRunCountsByState { state count } statusContextCountsByState { state count }
      } } } } }`

const QUERY = `query($q: String!, $after: String) {
  search(type: ISSUE_ADVANCED, first: ${PAGE_SIZE}, after: $after, query: $q) {
    issueCount
    nodes { ... on PullRequest {${prFields(3)}
    } }
  }
}`

export type Nodes<T> = { nodes: (T | null)[] }
type Count = { state: string; count: number }
type Contexts = { totalCount: number; checkRunCountsByState: Count[] | null; statusContextCountsByState: Count[] | null }
type Actor = { login?: string; name?: string; avatarUrl: string }
export type BaseRef = { compare: { behindBy: number; aheadBy: number } | null } | null
export type PrNode = {
  number: number
  title: string
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  isDraft: boolean
  updatedAt: string
  changedFiles: number
  additions: number
  deletions: number
  mergeable: string
  mergeStateStatus: string
  reviewDecision: string | null
  repository: { nameWithOwner: string }
  author: { login: string } | null
  headRefName: string
  isCrossRepository: boolean
  labels: Nodes<{ name: string; color: string }> | null
  reviewRequests: Nodes<{ requestedReviewer: Actor | null }> | null
  latestReviews: Nodes<{ author: Actor | null }> | null
  commits: Nodes<{ commit: { statusCheckRollup: { contexts: Contexts } | null } }>
  /** Only in the queries that compare. */
  baseRef?: BaseRef
}

/** The `gh` arguments that ask for a page. */
export function listArgs(page: number, repos: string[], query: string): string[] {
  const args = ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `q=${searchOf(repos, query)}`]
  // shortcut: GitHub's search cursor is base64 of `cursor:<offset>`, undocumented; walk endCursor if GitHub starts refusing it.
  return page ? [...args, '-f', `after=${btoa(`cursor:${page * PAGE_SIZE}`)}`] : args
}

export function parseList(stdout: string): { prs: Pr[]; pages: number } {
  const { issueCount, nodes } = (JSON.parse(stdout) as { data: { search: { issueCount: number } & Nodes<PrNode> } }).data.search
  return { prs: some(nodes).map(toPr), pages: Math.min(MAX_PAGES, Math.ceil(issueCount / PAGE_SIZE)) }
}

/** The `gh` arguments that compare PRs with their base. `prs` must be valid: they go in the query. */
export function distanceArgs(prs: [repo: string, number: number][]): string[] {
  const parts = prs.map(([repo, number], i) => {
    const [owner, name] = repo.split('/')
    return `p${i}: repository(owner: "${owner}", name: "${name}") { pullRequest(number: ${number}) { baseRef { compare(headRef: "refs/pull/${number}/head") { behindBy aheadBy } } } }`
  })
  return ['api', 'graphql', '-f', `query={ ${parts.join(' ')} }`]
}

export function parseDistance(stdout: string, count: number): (Distance | null)[] {
  const { data } = JSON.parse(stdout) as { data: Record<string, { pullRequest: { baseRef: BaseRef } | null } | null> }
  return Array.from({ length: count }, (_, i) => distanceOf(data[`p${i}`]?.pullRequest?.baseRef))
}

function distanceOf(base: BaseRef | undefined): Distance | null {
  return base?.compare ? { behind: base.compare.behindBy, ahead: base.compare.aheadBy } : null
}

export function prVariables(repo: string, number: number): string[] {
  const [owner, name] = repo.split('/')
  return ['-f', `owner=${owner}`, '-f', `name=${name}`, '-F', `number=${number}`]
}

/** The `gh` arguments that ask for what the filters suggest. `repos` must be valid `owner/name`: they go in the query. */
export function optionsArgs(repos: string[]): string[] {
  const fields = 'assignableUsers(first: 100) { nodes { login } } labels(first: 100, orderBy: { field: NAME, direction: ASC }) { nodes { name } }'
  const parts = repos.map((repo, i) => {
    const [owner, name] = repo.split('/')
    return `r${i}: repository(owner: "${owner}", name: "${name}") { ${fields} }`
  })
  return ['api', 'graphql', '-f', `query={ ${parts.join(' ')} }`]
}

export function parseOptions(stdout: string): { users: string[]; labels: string[] } {
  type Repo = { assignableUsers: Nodes<{ login: string }> | null; labels: Nodes<{ name: string }> | null }
  const repos = some(Object.values((JSON.parse(stdout) as { data: Record<string, Repo | null> }).data))
  const unique = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b))
  return {
    users: unique(repos.flatMap((r) => some(r.assignableUsers?.nodes).map((u) => u.login))),
    labels: unique(repos.flatMap((r) => some(r.labels?.nodes).map((l) => l.name)))
  }
}

/** `orca repo list --json` -> the `owner/name` of those on GitHub. */
export function parseRepos(stdout: string): string[] {
  type Repo = { gitRemoteIdentity?: { canonicalKey?: string } | null }
  const { repos } = (JSON.parse(stdout) as { result: { repos: Repo[] } }).result
  const names = repos.map((r) => /^github\.com\/(.+)$/.exec(r.gitRemoteIdentity?.canonicalKey ?? '')?.[1])
  return [...new Set(some(names).filter(isRepo))].sort()
}

/** `orca worktree list --json` -> the id of the worktree of a PR: the one linked to it, else the one on its branch. */
export function worktreeOf(stdout: string, repo: string, number: number, branch: string | null): string | null {
  type Worktree = { id: string; projectId?: string; branch?: string; linkedPR?: number | null; isArchived?: boolean; prunable?: boolean }
  const { worktrees } = (JSON.parse(stdout) as { result: { worktrees: Worktree[] } }).result
  // Prunable: its folder is gone.
  const own = worktrees.filter((w) => w.projectId?.toLowerCase() === `github:${repo}`.toLowerCase() && !w.isArchived && !w.prunable)
  return (own.find((w) => w.linkedPR === number) ?? own.find((w) => branch && w.branch === `refs/heads/${branch}`))?.id ?? null
}

export const isRepo = (repo: unknown): repo is string => typeof repo === 'string' && /^[\w-]+\/(?!\.\.?$)[\w.-]+$/.test(repo)

export const isCommit = (commit: unknown): commit is string => typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit)

export const some = <T>(nodes: (T | null | undefined)[] | undefined): T[] => (nodes ?? []).filter((n): n is T => n != null)

export function toPr(n: PrNode): Pr {
  const reviewers = reviewersOf(n)
  const { state, pill } = checksOf(some(n.commits.nodes)[0]?.commit.statusCheckRollup?.contexts)
  return {
    repo: n.repository.nameWithOwner,
    number: n.number,
    title: n.title,
    author: n.author?.login ?? null,
    branch: n.isCrossRepository ? null : n.headRefName,
    state: n.state.toLowerCase() as Pr['state'],
    draft: n.isDraft,
    updatedAt: n.updatedAt,
    files: n.changedFiles,
    additions: n.additions,
    deletions: n.deletions,
    labels: some(n.labels?.nodes),
    reviewers,
    review: reviewOf(n.reviewDecision, reviewers),
    checks: pill,
    merge: mergeOf(n, state),
    distance: distanceOf(n.baseRef)
  }
}

function reviewersOf(n: PrNode): Pr['reviewers'] {
  const byLogin = new Map<string, Pr['reviewers'][number]>()
  const actors = [...some(n.reviewRequests?.nodes).map((r) => r.requestedReviewer), ...some(n.latestReviews?.nodes).map((r) => r.author)]
  for (const actor of some(actors)) {
    const login = actor.login ?? actor.name
    if (login && !byLogin.has(login.toLowerCase())) byLogin.set(login.toLowerCase(), { login, avatarUrl: actor.avatarUrl })
  }
  return [...byLogin.values()]
}

function reviewOf(decision: string | null, reviewers: Pr['reviewers']): string {
  if (decision === 'APPROVED') return tr('Approved')
  if (decision === 'CHANGES_REQUESTED') return tr('Changes requested')
  if (!reviewers[0]) return tr('No reviewers')
  return reviewers.length > 1 ? `${reviewers[0].login} +${reviewers.length - 1}` : reviewers[0].login
}

type ChecksState = 'none' | 'success' | 'failure' | 'pending' | 'cancelled' | 'neutral'

const PASSED = new Set(['SUCCESS', 'SKIPPED'])
const FAILED = new Set(['FAILURE', 'ERROR', 'STARTUP_FAILURE', 'TIMED_OUT', 'STALE'])
const IDLE = new Set(['NEUTRAL', 'COMPLETED'])

type CheckKind = 'passed' | 'failed' | 'cancelled' | 'neutral' | 'pending'

export function checkKind(state: string): CheckKind {
  if (PASSED.has(state)) return 'passed'
  if (FAILED.has(state)) return 'failed'
  if (state === 'CANCELLED') return 'cancelled'
  return IDLE.has(state) ? 'neutral' : 'pending' // Not finished, whatever GitHub calls it; ACTION_REQUIRED waits for a person.
}

function checksOf(contexts: Contexts | undefined): { state: ChecksState; pill: Pill } {
  const counts: Record<CheckKind, number> = { passed: 0, failed: 0, cancelled: 0, neutral: 0, pending: 0 }
  for (const { state, count } of [...(contexts?.checkRunCountsByState ?? []), ...(contexts?.statusContextCountsByState ?? [])]) {
    counts[checkKind(state)] += count
  }
  const { passed, failed, cancelled, neutral, pending } = counts
  if (!contexts?.totalCount) return { state: 'none', pill: { label: tr('No checks found'), tone: 'neutral' } }
  if (failed) return { state: 'failure', pill: { label: tr('{n} failing', { n: failed }), tone: 'danger' } }
  if (pending) return { state: 'pending', pill: { label: tr('{n} pending', { n: pending }), tone: 'warning' } }
  if (cancelled) return { state: 'cancelled', pill: { label: tr('Cancelled'), tone: 'neutral' } }
  if (passed) return { state: 'success', pill: { label: tr('{passed} of {total} checks passing', { passed, total: contexts.totalCount }), tone: 'success' } }
  return { state: 'neutral', pill: { label: tr('{n} unresolved', { n: neutral }), tone: 'neutral' } }
}

/** The first thing in the way of merging, in the order Tasks looks. */
function mergeOf(n: PrNode, checks: ChecksState): Pill {
  if (n.state === 'MERGED') return { label: tr('Merged'), tone: 'neutral' }
  if (n.state === 'CLOSED') return { label: tr('Closed'), tone: 'neutral' }
  if (n.isDraft) return { label: tr('Draft'), tone: 'neutral' }
  if (n.reviewDecision === 'REVIEW_REQUIRED') return { label: tr('Approval required'), tone: 'warning' }
  if (n.reviewDecision === 'CHANGES_REQUESTED') return { label: tr('Changes requested'), tone: 'danger' }
  if (n.mergeable === 'CONFLICTING' || n.mergeStateStatus === 'DIRTY') return { label: tr('Conflicts'), tone: 'danger' }
  if (n.mergeStateStatus === 'BEHIND') return { label: tr('Behind'), tone: 'warning' }
  if (n.mergeStateStatus === 'BLOCKED') return { label: tr('Blocked'), tone: 'danger' }
  if (n.mergeable === 'MERGEABLE' || ['CLEAN', 'UNSTABLE', 'HAS_HOOKS'].includes(n.mergeStateStatus)) {
    if (checks === 'failure') return { label: tr('Checks failed'), tone: 'danger' }
    if (checks === 'cancelled') return { label: tr('Cancelled'), tone: 'neutral' }
    if (checks === 'pending') return { label: tr('Checks pending'), tone: 'warning' }
    return { label: tr('Able to merge'), tone: 'success' }
  }
  return checks === 'success' ? { label: tr('Checks passed'), tone: 'success' } : { label: tr('Checking'), tone: 'neutral' }
}
