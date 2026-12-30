// What GitHub answers -> what the page of one PR shows.
import { tr, type Text } from './i18n'
import type { Check, Comment, Entry, Pill, PrDetail, PrFile } from './protocol'
import { checkKind, prFields, prVariables, some, toPr, type Nodes, type PrNode } from './prs'

// Orca refuses answers over 1 MiB: what goes past this is left out, and counted.
const BUDGET = 900 * 1024
const sizeOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

const FILES_PER_PAGE = 50
// GitHub lists at most 3000 files.
export const MAX_FILE_PAGES = 3000 / FILES_PER_PAGE

const COMMENT = 'author { login avatarUrl(size: 40) } createdAt bodyHTML'
const QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {${prFields(20)}
      ${COMMENT} baseRefName headRefName headRefOid isCrossRepository headRepositoryOwner { login }
      comments(last: 100) { totalCount nodes { ${COMMENT} } }
      reviews(last: 100) { totalCount nodes { ${COMMENT} state submittedAt } }
      reviewThreads(last: 100) { totalCount nodes {
        path line isResolved isOutdated
        code: comments(first: 1) { nodes { diffHunk } }
        comments(first: 50) { totalCount nodes { ${COMMENT} } }
      } }
      runs: commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { totalCount nodes {
        ... on CheckRun { name status conclusion detailsUrl startedAt completedAt checkSuite { workflowRun { workflow { name } } } }
        ... on StatusContext { context state targetUrl }
      } } } } } }
  } }
}`

type Counted<T> = Nodes<T> & { totalCount: number }
type CommentNode = { author: { login: string; avatarUrl: string } | null; createdAt: string; bodyHTML: string }
type ReviewNode = CommentNode & { state: string; submittedAt: string | null }
type ThreadNode = {
  path: string
  line: number | null
  isResolved: boolean
  isOutdated: boolean
  code: Nodes<{ diffHunk: string }>
  comments: Counted<CommentNode>
}
type RunNode = {
  name: string
  status: string
  conclusion: string | null
  detailsUrl: string | null
  startedAt: string | null
  completedAt: string | null
  checkSuite: { workflowRun: { workflow: { name: string } } | null } | null
}
type StatusNode = { context: string; state: string; targetUrl: string | null }
type DetailNode = PrNode & CommentNode & {
  baseRefName: string
  headRefName: string
  headRefOid: string
  isCrossRepository: boolean
  headRepositoryOwner: { login: string } | null
  comments: Counted<CommentNode>
  reviews: Counted<ReviewNode> | null
  reviewThreads: Counted<ThreadNode>
  runs: Nodes<{ commit: { statusCheckRollup: { contexts: Counted<RunNode | StatusNode> } | null } }>
}

/** The `gh` arguments that ask for a PR. */
export function detailArgs(repo: string, number: number): string[] {
  return ['api', 'graphql', '-f', `query=${QUERY}`, ...prVariables(repo, number)]
}

export function parseDetail(stdout: string): PrDetail {
  const n = (JSON.parse(stdout) as { data: { repository: { pullRequest: DetailNode } } }).data.repository.pullRequest
  const contexts = some(n.runs.nodes)[0]?.commit.statusCheckRollup?.contexts
  const checks = some(contexts?.nodes)
  const detail: PrDetail = {
    pr: toPr(n),
    description: toComment(n),
    base: n.baseRefName,
    head: n.isCrossRepository ? `${n.headRepositoryOwner?.login ?? 'unknown'}:${n.headRefName}` : n.headRefName,
    commit: n.headRefOid,
    conversation: [],
    hidden: 0,
    checks: checks.map((c) => ({ kind: checkKind(stateOf(c)), check: toCheck(c) }))
      .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).map(({ check }) => check),
    hiddenChecks: (contexts?.totalCount ?? 0) - checks.length
  }
  return { ...detail, ...conversationOf(n, BUDGET - sizeOf(detail)) }
}

const toComment = (n: CommentNode): Comment => ({
  author: n.author?.login ?? null, avatarUrl: n.author?.avatarUrl ?? null, at: n.createdAt, html: n.bodyHTML
})

const REVIEW: Record<string, Text> = { APPROVED: 'approved', CHANGES_REQUESTED: 'requested changes', DISMISSED: 'review dismissed' }

/** The newest entries that fit in `budget` bytes, the oldest first. */
function conversationOf(n: DetailNode, budget: number): Pick<PrDetail, 'conversation' | 'hidden'> {
  const missing = (list: Counted<unknown> | null) => (list ? list.totalCount - some(list.nodes).length : 0)
  const threads = some(n.reviewThreads.nodes)
  let hidden = [n.comments, n.reviews, n.reviewThreads, ...threads.map((t) => t.comments)].reduce((sum, list) => sum + missing(list), 0)

  const entries: Entry[] = some(n.comments.nodes).map((c) => ({ kind: 'comment', ...toComment(c) }))
  for (const r of some(n.reviews?.nodes)) {
    // One without words only holds its threads, which are listed; one not submitted is the person's own draft.
    if (!r.submittedAt || (r.state === 'COMMENTED' && !r.bodyHTML)) continue
    entries.push({ kind: 'review', ...toComment(r), at: r.submittedAt, state: tr(REVIEW[r.state] ?? 'reviewed') })
  }
  for (const t of threads) {
    const [first, ...replies] = some(t.comments.nodes).map(toComment)
    if (!first) continue
    const hunk = (some(t.code.nodes)[0]?.diffHunk ?? '').split('\n').filter((line) => !line.startsWith('@@')).slice(-4).join('\n')
    entries.push({ kind: 'thread', ...first, path: t.path, line: t.line, resolved: t.isResolved, outdated: t.isOutdated, hunk, replies })
  }
  entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))

  let from = entries.length
  while (from && (budget -= sizeOf(entries[from - 1]) + 1) >= 0) from--
  hidden += entries.slice(0, from).reduce((sum, e) => sum + 1 + (e.kind === 'thread' ? e.replies.length : 0), 0)
  return { conversation: entries.slice(from), hidden }
}

const ORDER = ['failed', 'pending', 'cancelled', 'neutral', 'passed'] as const
const TONE = { failed: 'danger', pending: 'warning', cancelled: 'neutral', neutral: 'neutral', passed: 'success' } satisfies Record<string, Pill['tone']>

const stateOf = (c: RunNode | StatusNode): string => ('context' in c ? c.state : (c.status === 'COMPLETED' && c.conclusion) || c.status)

function toCheck(c: RunNode | StatusNode): Check {
  const state = stateOf(c)
  const words = state.toLowerCase().replaceAll('_', ' ')
  const pill = { label: tr((words[0]!.toUpperCase() + words.slice(1)) as Text), tone: TONE[checkKind(state)] }
  if ('context' in c) return { ...pill, name: c.context, workflow: null, url: c.targetUrl, seconds: null }
  const seconds = c.startedAt && c.completedAt ? Math.max(0, (Date.parse(c.completedAt) - Date.parse(c.startedAt)) / 1000) : null
  return { ...pill, name: c.name, workflow: c.checkSuite?.workflowRun?.workflow.name ?? null, url: c.detailsUrl, seconds }
}

/** The `gh` arguments that ask for a page of files. `repo` must be a valid `owner/name`: it goes in the path. */
export const filesArgs = (repo: string, number: number, page: number): string[] =>
  ['api', '--method', 'GET', `repos/${repo}/pulls/${number}/files?per_page=${FILES_PER_PAGE}&page=${page + 1}`]

export function parseFiles(stdout: string, page: number): { files: PrFile[]; more: boolean } {
  type FileNode = { filename: string; previous_filename?: string; status: string; additions: number; deletions: number; patch?: string }
  const nodes = JSON.parse(stdout) as FileNode[]
  let budget = BUDGET
  const files = nodes.map((f): PrFile => {
    const file = { path: f.filename, oldPath: f.previous_filename ?? null, status: f.status, additions: f.additions, deletions: f.deletions }
    budget -= sizeOf(file) + 20
    // A diff that does not fit is left out alone: the smaller ones after it still show.
    const size = f.patch ? sizeOf(f.patch) : 0
    if (!f.patch || size > budget) return { ...file, patch: null }
    budget -= size
    return { ...file, patch: f.patch }
  })
  return { files, more: nodes.length === FILES_PER_PAGE && page + 1 < MAX_FILE_PAGES }
}
