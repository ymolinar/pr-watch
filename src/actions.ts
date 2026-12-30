// What the page of a PR can do in GitHub besides a rebase. Each write is checked just before, sent once and never retried.
import { tr } from './i18n'
import type { Action, ActionCheck } from './protocol'
import { isCommit, prVariables, some, type Nodes } from './prs'

const QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed viewerDefaultMergeMethod deleteBranchOnMerge
    labels(first: 100, orderBy: { field: NAME, direction: ASC }) { totalCount nodes { id name } }
    assignableUsers(first: 100) { totalCount nodes { login } }
    pullRequest(number: $number) {
      id state isDraft mergeable mergeStateStatus isMergeQueueEnabled viewerDidAuthor viewerCanClose viewerCanLabel
      headRefOid headRefName baseRefName author { login }
      labels(first: 100) { nodes { id name } }
      reviewRequests(first: 100) { nodes { requestedReviewer { ... on User { login } } } }
    }
  }
}`

type Label = { id: string; name: string }
type Target = {
  viewerPermission: string | null
  mergeCommitAllowed: boolean
  squashMergeAllowed: boolean
  rebaseMergeAllowed: boolean
  viewerDefaultMergeMethod: string
  deleteBranchOnMerge: boolean
  labels: (Nodes<Label> & { totalCount: number }) | null
  assignableUsers: Nodes<{ login: string }> & { totalCount: number }
  pullRequest: {
    id: string
    state: string
    isDraft: boolean
    mergeable: string
    mergeStateStatus: string
    isMergeQueueEnabled: boolean
    viewerDidAuthor: boolean
    viewerCanClose: boolean
    viewerCanLabel: boolean
    headRefOid: string
    headRefName: string
    baseRefName: string
    author: { login: string } | null
    labels: Nodes<Label> | null
    reviewRequests: Nodes<{ requestedReviewer: { login?: string } | null }> | null
  }
}
type Run = (args: string[], signal: AbortSignal) => Promise<string>

export const MAX_BODY = 60_000

const refuse = (code: string, message: string) => Object.assign(new Error(message), { code })
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))
const may = (t: Target, ...permissions: string[]) => permissions.includes(t.viewerPermission ?? '')

/** Why GitHub's side does not allow each action; null when it does. */
function blocksOf(t: Target): ActionCheck['blocked'] {
  const pr = t.pullRequest
  const closed = pr.state === 'OPEN' ? null : tr('The pull request is not open.')
  return {
    approve: closed ?? (pr.viewerDidAuthor ? tr('GitHub does not let you approve your own pull request.') : null),
    merge: closed ?? mergeBlockOf(t),
    close: closed ?? (pr.viewerCanClose ? null : tr('GitHub does not let you close this pull request.')),
    reviewers: closed ?? (may(t, 'TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN') ? null : tr('You have no permission to ask for reviews here.')),
    labels: pr.viewerCanLabel ? null : tr('GitHub does not let you change the labels of this pull request.')
  }
}

/** Only what GitHub calls ready: it lets an administrator merge over the rules of the branch, and this does not. */
function mergeBlockOf(t: Target): string | null {
  const { isDraft, mergeable, mergeStateStatus: status, isMergeQueueEnabled, baseRefName: base } = t.pullRequest
  if (!may(t, 'WRITE', 'MAINTAIN', 'ADMIN')) return tr('You have no permission to merge here.')
  if (isDraft) return tr('It is a draft.')
  if (isMergeQueueEnabled) return tr('{base} uses a merge queue: merge it in GitHub.', { base })
  if (mergeable === 'CONFLICTING' || status === 'DIRTY') return tr('It has conflicts with {base}: resolve them by hand.', { base })
  if (status === 'BEHIND') return tr('The branch is behind {base}: rebase it first.', { base })
  if (status === 'BLOCKED') return tr('The rules of {base} do not allow it yet: a review, a check or something else is missing.', { base })
  if (mergeable !== 'MERGEABLE' || !['CLEAN', 'UNSTABLE', 'HAS_HOOKS'].includes(status)) return tr('GitHub is still working out whether it can be merged: try again in a moment.')
  return methodsOf(t).length ? null : tr('The repository allows no way of merging.')
}

/** The one GitHub would offer goes first. */
function methodsOf(t: Target): ActionCheck['methods'] {
  const methods: ActionCheck['methods'] = []
  if (t.mergeCommitAllowed) methods.push('merge')
  if (t.squashMergeAllowed) methods.push('squash')
  if (t.rebaseMergeAllowed) methods.push('rebase')
  const first = t.viewerDefaultMergeMethod.toLowerCase()
  return methods.sort((a, b) => Number(b === first) - Number(a === first))
}

const requestedOf = (t: Target) => some(some(t.pullRequest.reviewRequests?.nodes).map((r) => r.requestedReviewer?.login))
/** Those of the PR first: it may have some past the first 100 of the repository. */
const labelsOf = (t: Target) => [...new Map([...some(t.pullRequest.labels?.nodes), ...some(t.labels?.nodes)].map((l) => [l.name, l])).values()]
const peopleOf = (t: Target) => [...new Set([...requestedOf(t), ...some(t.assignableUsers.nodes).map((u) => u.login)])]
  .filter((login) => login !== t.pullRequest.author?.login)

const isNames = (names: unknown): names is string[] => Array.isArray(names) && names.length <= 100 && names.every((n) => typeof n === 'string')

/** The action, when it is one: the board is not trusted. */
function validAction(action: Action | null | undefined): Action {
  const bad = (what: string) => refuse('invalid_params', what)
  switch (action?.kind) {
    case 'comment':
    case 'approve':
      if (typeof action.body !== 'string' || action.body.length > MAX_BODY) throw bad('body')
      if (action.kind === 'comment' && !action.body.trim()) throw bad('body')
      if (action.kind === 'approve' && !isCommit(action.head)) throw bad('head')
      return action
    case 'merge':
      if (!isCommit(action.head)) throw bad('head')
      if (!['merge', 'squash', 'rebase'].includes(action.method)) throw bad('method')
      return action
    case 'close':
      return action
    case 'labels':
    case 'reviewers':
      if (!isNames(action.add) || !isNames(action.remove) || !(action.add.length + action.remove.length)) throw bad(action.kind)
      return action
    default:
      throw bad('action')
  }
}

export function createActions(log: (text: string) => void, gh: Run, stopping: AbortSignal) {
  /** The PRs with an action under way: one at a time each. */
  const running = new Set<string>()

  async function read(repo: string, number: number, signal: AbortSignal): Promise<Target> {
    const out = await gh(['api', 'graphql', '-f', `query=${QUERY}`, ...prVariables(repo, number)], signal)
    return (JSON.parse(out) as { data: { repository: Target } }).data.repository
  }

  /** The requests that do it, in order. `-f` sends the text as it is: `-F` would read a file from `@name`. */
  function requestsOf(repo: string, number: number, action: Action, t: Target | null): string[][] {
    const rest = (method: string, path: string, ...fields: string[]) =>
      ['api', '--method', method, `repos/${repo}/${path}`, ...fields.flatMap((field) => ['-f', field])]
    switch (action.kind) {
      case 'comment':
        return [rest('POST', `issues/${number}/comments`, `body=${action.body}`)]
      case 'approve':
        return [rest('POST', `pulls/${number}/reviews`, 'event=APPROVE', `commit_id=${action.head}`, ...(action.body.trim() ? [`body=${action.body}`] : []))]
      case 'merge':
        // With `sha` GitHub refuses when someone pushed meanwhile.
        return [rest('PUT', `pulls/${number}/merge`, `merge_method=${action.method}`, `sha=${action.head}`)]
      case 'close':
        return [rest('PATCH', `pulls/${number}`, 'state=closed')]
      case 'reviewers': {
        const fields = (logins: string[]) => logins.map((login) => `reviewers[]=${login}`)
        return [
          ...(action.add.length ? [rest('POST', `pulls/${number}/requested_reviewers`, ...fields(action.add))] : []),
          ...(action.remove.length ? [rest('DELETE', `pulls/${number}/requested_reviewers`, ...fields(action.remove))] : [])
        ]
      }
      case 'labels': {
        const ids = new Map(labelsOf(t!).map((l) => [l.name, l.id]))
        const list = (name: string, labels: string[]) => labels.flatMap((label) => ['-f', `${name}[]=${ids.get(label)}`])
        const parts = [
          ...(action.add.length ? [['$add: [ID!]!', 'addLabelsToLabelable(input: { labelableId: $id, labelIds: $add }) { clientMutationId }']] : []),
          ...(action.remove.length ? [['$remove: [ID!]!', 'removeLabelsFromLabelable(input: { labelableId: $id, labelIds: $remove }) { clientMutationId }']] : [])
        ]
        const query = `mutation($id: ID!, ${parts.map(([variable]) => variable).join(', ')}) { ${parts.map(([, field]) => field).join(' ')} }`
        return [['api', 'graphql', '-f', `query=${query}`, '-f', `id=${t!.pullRequest.id}`, ...list('add', action.add), ...list('remove', action.remove)]]
      }
    }
  }

  function refuseUnlessAllowed(action: Exclude<Action, { kind: 'comment' }>, t: Target) {
    const blocked = blocksOf(t)[action.kind]
    if (blocked) throw refuse('conflict', blocked)
    if ('head' in action && action.head !== t.pullRequest.headRefOid) throw refuse('conflict', tr('The branch changed since you loaded this page. Nothing was done: refresh and look at it again.'))
    if (action.kind === 'merge' && !methodsOf(t).includes(action.method)) throw refuse('conflict', tr('The repository does not allow that way of merging.'))
    if (action.kind === 'labels' || action.kind === 'reviewers') {
      const known = action.kind === 'labels' ? labelsOf(t).map((l) => l.name) : peopleOf(t)
      const lost = [...action.add, ...action.remove].find((name) => !known.includes(name))
      if (lost !== undefined) throw refuse('conflict', tr('{name} is not available any more. Nothing was done.', { name: lost }))
    }
  }

  async function act(repo: string, number: number, action: Action): Promise<void> {
    let target: Target | null = null
    if (action.kind !== 'comment') {
      target = await read(repo, number, stopping)
      refuseUnlessAllowed(action, target)
    }
    stopping.throwIfAborted()
    log(`${repo}#${number}: ${action.kind}`)
    let done = 0
    try {
      for (const args of requestsOf(repo, number, action, target)) {
        await gh(args, stopping)
        done++
      }
    } catch (e) {
      const reason = reasonOf(e)
      log(`${repo}#${number}: ${action.kind} failed: ${reason}`)
      throw new Error([
        ...(done ? [tr('The new reviewers were asked, but the others were not removed.')] : []), reason,
        // GitHub refused it for sure only with a 4xx: any other error may come after it was done.
        ...(/\(HTTP 4\d\d\)/.test(reason) ? [] : [tr('It may have been done all the same: look at it in GitHub before trying again.')])
      ].join(' '))
    }
  }

  return {
    async check(repo: string, number: number, signal: AbortSignal): Promise<ActionCheck> {
      const t = await read(repo, number, signal)
      const on = new Set(some(t.pullRequest.labels?.nodes).map((l) => l.name))
      const requested = requestedOf(t)
      return {
        blocked: blocksOf(t),
        head: t.pullRequest.headRefOid,
        branch: t.pullRequest.headRefName,
        base: t.pullRequest.baseRefName,
        methods: methodsOf(t),
        unstable: t.pullRequest.mergeStateStatus === 'UNSTABLE',
        deletesBranch: t.deleteBranchOnMerge,
        labels: labelsOf(t).map(({ name }) => ({ name, on: on.has(name) })),
        moreLabels: (t.labels?.totalCount ?? 0) > some(t.labels?.nodes).length,
        reviewers: peopleOf(t).map((login) => ({ login, on: requested.includes(login) })),
        moreReviewers: t.assignableUsers.totalCount > some(t.assignableUsers.nodes).length
      }
    },
    async run(repo: string, number: number, input: Action | null | undefined): Promise<void> {
      const action = validAction(input)
      const key = `${repo.toLowerCase()}#${number}`
      if (running.has(key)) throw refuse('conflict', tr('Another action on this pull request is under way: wait for it to end.'))
      running.add(key)
      try {
        await act(repo, number, action)
      } finally {
        running.delete(key)
      }
    }
  }
}
