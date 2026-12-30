// Rebases the remote branch of a PR: GitHub does it, and only what this file allows. It never writes in a local clone.
import type { OrcaWorkerApi } from 'orca/worker'
import { tr } from './i18n'
import type { RebaseCheck, Rebased } from './protocol'
import { isCommit, isRepo, prVariables } from './prs'

const QUERY = `query($owner: String!, $name: String!, $number: Int!, $head: String!) {
  repository(owner: $owner, name: $name) { viewerPermission defaultBranchRef { name } pullRequest(number: $number) {
    id state viewerDidAuthor isCrossRepository mergeable
    headRefName headRefOid headRef { id } baseRefName baseRef { compare(headRef: $head) { behindBy } }
  } }
}`
// With `expectedHeadOid` GitHub refuses when someone pushed meanwhile: `gh pr update-branch` cannot ask for that.
const MUTATION = `mutation($id: ID!, $head: GitObjectID!) {
  updatePullRequestBranch(input: { pullRequestId: $id, expectedHeadOid: $head, updateMethod: REBASE }) { pullRequest { id } }
}`

// The board waits 120 s at most, and the last look may take the 30 s of a `gh`.
const LOOK_UNTIL = 80_000
const LOOK_EVERY = 3000
const MAX_SAVED = 100

type Target = {
  id: string
  state: string
  viewerDidAuthor: boolean
  isCrossRepository: boolean
  mergeable: string
  headRefName: string
  headRefOid: string
  headRef: { id: string } | null
  baseRefName: string
  baseRef: { compare: { behindBy: number } | null } | null
  defaultBranch: string | null
  viewerPermission: string | null
}
/** The commit a branch was at before a rebase. */
type Saved = { repo: string; number: number; commit: string; at: string }
type Run = (args: string[], signal: AbortSignal) => Promise<string>

const refuse = (code: string, message: string) => Object.assign(new Error(message), { code })
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))
export const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** Why GitHub's side does not allow it; null when it does. */
function blockOf(t: Target): string | null {
  const behind = t.baseRef?.compare?.behindBy
  if (!t.viewerDidAuthor) return tr('Only your own pull requests can be rebased.')
  if (t.state !== 'OPEN') return tr('The pull request is not open.')
  if (t.isCrossRepository) return tr('The branch comes from a fork.')
  if (!t.headRef) return tr('The branch no longer exists in GitHub.')
  if (!t.defaultBranch || t.headRefName === t.defaultBranch) return tr('The branch is the main one of the repository.')
  if (t.mergeable === 'CONFLICTING') return tr('It has conflicts with {base}: resolve them by hand.', { base: t.baseRefName })
  if (behind == null) return tr('GitHub did not say whether the branch is behind.')
  if (!behind) return tr('The branch is up to date with {base}.', { base: t.baseRefName })
  if (t.mergeable !== 'MERGEABLE') return tr('GitHub is still working out whether there are conflicts: try again in a moment.')
  // Not `viewerCanUpdateBranch`: it is false wherever the repository does not suggest updating branches, though GitHub accepts it.
  if (!['WRITE', 'MAINTAIN', 'ADMIN'].includes(t.viewerPermission ?? '')) return tr('You have no permission to write in this repository.')
  return null
}

export function createRebaser(orca: OrcaWorkerApi, tools: { gh: Run; git: Run; orca: Run }, stopping: AbortSignal) {
  let running = false

  async function read(repo: string, number: number, signal: AbortSignal): Promise<Target> {
    const out = await tools.gh(['api', 'graphql', '-f', `query=${QUERY}`, '-f', `head=refs/pull/${number}/head`, ...prVariables(repo, number)], signal)
    type Repo = { viewerPermission: string | null; defaultBranchRef: { name: string } | null; pullRequest: Omit<Target, 'defaultBranch' | 'viewerPermission'> }
    const { viewerPermission, defaultBranchRef, pullRequest } = (JSON.parse(out) as { data: { repository: Repo } }).data.repository
    return { ...pullRequest, defaultBranch: defaultBranchRef?.name ?? null, viewerPermission }
  }

  /** The PR's branch in the clones Orca knows: what blocks the rebase, and the commands that bring each one up to date after it.
   *  shortcut: a branch in the middle of a local rebase counts as not checked out; read `git worktree list` if that ever matters. */
  async function readLocal(repo: string, { headRefName: branch, headRefOid: head }: Target, signal: AbortSignal) {
    type Clone = { path: string; gitRemoteIdentity?: { canonicalKey?: string; remoteName?: string } | null }
    const { repos } = (JSON.parse(await tools.orca(['repo', 'list', '--json'], signal)) as { result: { repos: Clone[] } }).result
    const update: string[] = []
    for (const { path, gitRemoteIdentity: remote } of repos) {
      if (remote?.canonicalKey?.toLowerCase() !== `github.com/${repo}`.toLowerCase()) continue
      const name = remote.remoteName ?? 'origin'
      const refs = await tools.git(['-C', path, 'for-each-ref', '--format=%(refname)%00%(upstream)%00%(objectname)%00%(worktreepath)', 'refs/heads'], signal)
      for (const line of refs.split('\n').filter(Boolean)) {
        const [ref, upstream, commit, worktree] = line.split('\0') as [string, string, string, string]
        if (ref !== `refs/heads/${branch}` && upstream !== `refs/remotes/${name}/${branch}`) continue
        const where = worktree || path
        // Without the lock it does not even refresh the index.
        if (worktree && (await tools.git(['--no-optional-locks', '-C', worktree, 'status', '--porcelain'], signal)).trim()) {
          return { blocked: tr('There are uncommitted changes in {path}.', { path: worktree }), update: [] }
        }
        if (commit !== head) {
          let ahead: string
          try {
            ahead = (await tools.git(['-C', path, 'rev-list', '--count', `${head}..${commit}`], signal)).trim()
          } catch (e) {
            signal.throwIfAborted()
            return { blocked: tr('Could not tell whether {path} has commits to push. Run git fetch there and try again. ({reason})', { path: where, reason: reasonOf(e) }), update: [] }
          }
          if (ahead !== '0') return { blocked: tr('There are commits not pushed in {path}: {n}.', { path: where, n: ahead }), update: [] }
        }
        const local = ref.slice('refs/heads/'.length)
        // `--keep` refuses to go over changes made meanwhile.
        update.push(worktree
          ? `git -C ${quote(worktree)} fetch ${quote(name)} && git -C ${quote(worktree)} reset --keep ${quote(`${name}/${branch}`)}`
          : `git -C ${quote(path)} fetch ${quote(name)} ${quote(`+${branch}:${local}`)}`)
      }
    }
    return { blocked: null, update }
  }

  async function look(repo: string, number: number, signal: AbortSignal) {
    const target = await read(repo, number, signal)
    const blocked = blockOf(target)
    return { target, ...(blocked ? { blocked, update: [] } : await readLocal(repo, target, signal)) }
  }

  async function readSaved(): Promise<Saved[]> {
    const saved = await orca.storage.get('rebases')
    return (Array.isArray(saved) ? saved : []).filter((s): s is Saved => isRepo((s as Saved | null)?.repo))
  }

  /** Rejects when `stopping` aborts first, and leaves no timer. */
  const wait = (ms: number) => new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(new Error(tr('PR Watch stopped'))) }
    const timer = setTimeout(() => { stopping.removeEventListener('abort', stop); resolve() }, ms)
    stopping.addEventListener('abort', stop, { once: true })
  })

  async function rebase(repo: string, number: number, head: string): Promise<Rebased> {
    const started = Date.now()
    const { target, blocked, update } = await look(repo, number, stopping)
    if (blocked) throw refuse('conflict', blocked)
    if (target.headRefOid !== head) throw refuse('conflict', tr('The branch changed since you were asked. Nothing was done: look at it again.'))

    // Before asking, so that the commit is not lost whatever happens next.
    const isThis = (s: Saved) => s.repo === repo && s.number === number && s.commit === head
    await orca.storage.set('rebases', [{ repo, number, commit: head, at: new Date().toISOString() }, ...(await readSaved()).filter((s) => !isThis(s))].slice(0, MAX_SAVED))
    stopping.throwIfAborted()

    orca.log(`${repo}#${number}: rebasing ${target.headRefName}, now at ${head}`)
    let failed: string | null = null
    // Never tried twice: an error may come after GitHub did it.
    await tools.gh(['api', 'graphql', '-f', `query=${MUTATION}`, '-f', `id=${target.id}`, '-f', `head=${head}`], stopping).catch((e) => { failed = reasonOf(e) })

    let now: string | null = null
    for (;;) {
      now = await read(repo, number, stopping).then((t) => t.headRefOid, () => null)
      stopping.throwIfAborted()
      if (failed || (now && now !== head) || Date.now() - started > LOOK_UNTIL) break
      await wait(LOOK_EVERY)
    }
    const after = now === head ? null : now
    orca.log(`${repo}#${number}: ${failed ? `rebase failed: ${failed}` : 'rebase accepted'}; the branch is at ${now ?? 'an unknown commit'}`)
    if (failed && !after) {
      throw new Error(`${failed} ${now ? tr('The branch has not changed so far.') : tr('Could not see whether the branch changed: look at it in GitHub before trying again.')}`)
    }
    return {
      before: head, after, update,
      note: failed ? tr('GitHub answered with an error, but the branch did change: check it. ({reason})', { reason: failed })
        : after ? null : tr('GitHub accepted it, but the new commit is not visible yet: wait for it before updating your local branch.')
    }
  }

  return {
    async check(repo: string, number: number, signal: AbortSignal): Promise<RebaseCheck> {
      const { target: t, blocked } = await look(repo, number, signal)
      const previous = (await readSaved()).find((s) => s.repo === repo && s.number === number && s.commit !== t.headRefOid)
      return {
        blocked, branch: t.headRefName, base: t.baseRefName, head: t.headRefOid, behind: t.baseRef?.compare?.behindBy ?? 0,
        previous: previous ? { commit: previous.commit, at: previous.at } : null
      }
    },
    /** `head` is the commit the person saw when they said yes. */
    async run(repo: string, number: number, head: unknown): Promise<Rebased> {
      if (!isCommit(head)) throw refuse('invalid_params', 'head')
      if (running) throw refuse('conflict', tr('Another rebase is under way: wait for it to end.'))
      running = true
      try {
        return await rebase(repo, number, head)
      } finally {
        running = false
      }
    }
  }
}
