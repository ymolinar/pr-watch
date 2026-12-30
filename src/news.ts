// What a check of a watched PR finds, and what is new since the one before: the lines of its notification.
import { plural, tr } from './i18n'
import type { Pr } from './protocol'
import { prFields, prVariables, some, toPr, type BaseRef, type Nodes, type PrNode } from './prs'

/** What the last check saw. It is saved, so that a restart neither repeats a notice nor misses what came meanwhile. */
export type Seen = {
  /** When the newest comment or review was written, ISO 8601; empty before the first. */
  at: string
  head: string
  ci: 'success' | 'failure' | 'pending'
  /** Null while GitHub has not said. */
  behind: boolean | null
  conflict: boolean | null
  /** Those asked for a review and still to answer. */
  requested: string[]
}

// Each comment on the code, replies included, belongs to a review: `reviews` covers them all.
// `mergeStateStatus` is not enough to know if the branch is behind: BLOCKED and UNKNOWN hide it.
// shortcut: more than 50 comments or reviews between two checks are not all counted; ask for pages if that ever matters.
const QUERY = `query($owner: String!, $name: String!, $number: Int!, $head: String!) {
  viewer { login }
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {${prFields(3)}
      headRefOid baseRef { compare(headRef: $head) { behindBy aheadBy } }
      comments(last: 50) { nodes { createdAt author { login } } }
      reviews(last: 50) { nodes { state submittedAt author { login } comments { totalCount } } }
      suites: commits(last: 1) { nodes { commit { checkSuites(first: 100) { nodes { status workflowRun { id } } } } } }
  } }
}`

type Author = { login: string } | null
type NewsNode = PrNode & {
  headRefOid: string
  baseRef: BaseRef
  comments: Nodes<{ createdAt: string; author: Author }>
  reviews: Nodes<{ state: string; submittedAt: string | null; author: Author; comments: { totalCount: number } }> | null
  suites: Nodes<{ commit: { checkSuites: Nodes<{ status: string; workflowRun: { id: string } | null }> | null } }>
}

/** The `gh` arguments that check a PR. */
export function checkArgs(repo: string, number: number): string[] {
  return ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `head=refs/pull/${number}/head`, ...prVariables(repo, number)]
}

/** `news` is empty when there is no check before to compare with. */
export function readCheck(stdout: string, old: Seen | null): { pr: Pr; seen: Seen; news: string[] } {
  const { viewer, repository } = (JSON.parse(stdout) as { data: { viewer: { login: string }; repository: { pullRequest: NewsNode } } }).data
  const n = repository.pullRequest
  const pr = toPr(n)
  const comments = some(n.comments.nodes)
  // One not submitted is the person's own draft.
  const reviews = some(n.reviews?.nodes).flatMap((r) => (r.submittedAt ? [{ ...r, at: r.submittedAt }] : []))
  const behindBy = n.baseRef?.compare?.behindBy
  const seen: Seen = {
    at: [old?.at ?? '', ...comments.map((c) => c.createdAt), ...reviews.map((r) => r.at)].sort().at(-1)!,
    head: n.headRefOid,
    ci: ciOf(n, pr),
    behind: behindBy == null ? old?.behind ?? null : behindBy > 0,
    // GitHub works it out on demand and says UNKNOWN meanwhile.
    conflict: n.mergeable === 'UNKNOWN' ? old?.conflict ?? null : n.mergeable === 'CONFLICTING',
    requested: some(some(n.reviewRequests?.nodes).map((r) => r.requestedReviewer)).flatMap((a) => a.login ?? a.name ?? []).sort()
  }
  if (!old) return { pr, seen, news: [] }

  const isNew = (at: string, author: Author) => at > old.at && author?.login !== viewer.login
  const nameOf = (author: Author) => author?.login ?? tr('Someone')
  const news: string[] = []
  if (pr.state !== 'open') news.push(pr.state === 'merged' ? tr('Merged') : tr('Closed'))

  const talk = new Map<string, { comments: number; onCode: number }>()
  const talkOf = (name: string) => talk.get(name) ?? talk.set(name, { comments: 0, onCode: 0 }).get(name)!
  for (const { at, author, state, comments: { totalCount } } of reviews) {
    if (!isNew(at, author)) continue
    const name = nameOf(author)
    const onCode = totalCount ? ` (${plural(totalCount, '1 comment on the code', '{n} comments on the code')})` : ''
    if (/copilot/i.test(name)) news.push(tr('Copilot finished its review') + onCode)
    else if (state === 'CHANGES_REQUESTED') news.push(tr('{name} requested changes', { name }) + onCode)
    else if (state === 'APPROVED') news.push(tr('{name} approved', { name }) + onCode)
    else if (state === 'COMMENTED' && !totalCount) news.push(tr('{name} left a review', { name }))
    // A reply on the code is a review of its own: they are added up.
    else if (state === 'COMMENTED') talkOf(name).onCode += totalCount
  }
  for (const { createdAt, author } of comments) if (isNew(createdAt, author)) talkOf(nameOf(author)).comments++
  for (const [name, said] of talk) {
    if (said.comments) news.push(plural(said.comments, '{name}: 1 new comment', '{name}: {n} new comments', { name }))
    if (said.onCode) news.push(plural(said.onCode, '{name}: 1 new comment on the code', '{name}: {n} new comments on the code', { name }))
  }

  // On a merged or closed PR these no longer matter.
  if (pr.state === 'open') {
    const pushed = seen.head !== old.head
    if (seen.ci !== 'pending' && (pushed || seen.ci !== old.ci)) news.push(seen.ci === 'success' ? tr('Checks passed') : tr('Checks: {label}', { label: pr.checks.label }))
    if (seen.conflict && old.conflict === false) news.push(tr('Conflicts with the base branch'))
    for (const name of seen.requested) {
      if (!old.requested.includes(name)) news.push(name === viewer.login ? tr('Your review was requested') : tr('Review requested from {name}', { name }))
    }
    if (pushed) news.push(tr('New commits'))
    if (seen.behind && old.behind === false) news.push(tr('Behind the base branch'))
  }
  return { pr, seen, news }
}

/** Jobs that wait for others are not among the checks until they start: a workflow still running means more to come. */
function ciOf(n: NewsNode, pr: Pr): Seen['ci'] {
  if (pr.checks.tone === 'danger') return 'failure'
  // Suites without a workflow are of apps that may never report.
  const running = some(some(n.suites.nodes)[0]?.commit.checkSuites?.nodes).some((s) => s.workflowRun && s.status !== 'COMPLETED')
  return pr.checks.tone === 'success' && !running ? 'success' : 'pending'
}
