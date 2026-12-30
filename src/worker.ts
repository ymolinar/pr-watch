// The plugin's backend: the only side that runs `gh`. Orca transpiles this file when it loads: no build step.
import type { OrcaWorkerApi } from 'orca/worker'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import './protocol'
import { createActions } from './actions'
import { detailArgs, filesArgs, MAX_FILE_PAGES, parseDetail, parseFiles } from './detail'
import { setLocale, tr } from './i18n'
import { distanceArgs, isRepo, listArgs, MAX_PAGES, optionsArgs, PAGE_SIZE, parseDistance, parseList, parseOptions, parseRepos, worktreeOf } from './prs'
import { createRebaser, quote } from './rebase'
import { createWatcher } from './watch'

// Orca's worker does not inherit the login shell PATH.
const PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].join(':')

const BOARD = fileURLToPath(new URL('../board/prs.prwatch', import.meta.url))

// Orca does not tell a plugin its id: it installs it in `plugins/<id>/<hash>/`, and one loaded from a folder is `local.`.
export const pluginKey = (board: string): string =>
  /\/([\w-]+\.pr-watch)\/[0-9a-f]{64}\/board\/prs\.prwatch$/.exec(board)?.[1] ?? 'local.pr-watch'

// Aborted by deactivate: a stopped worker does not take its `gh` processes with it.
let stopping = new AbortController()

// Runs a program with an argument list (never a shell line) and answers its stdout; rejects when it fails or `signal` aborts.
const run = (file: string) => (args: string[], signal?: AbortSignal): Promise<string> =>
  new Promise((resolve, reject) =>
    execFile(file, args, { signal, timeout: 30000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PATH } }, (err, out, errOut) =>
      err ? reject(new Error(errOut.trim() || (err.killed && !signal?.aborted ? tr('{program} did not answer in 30 s', { program: file }) : err.message))) : resolve(out)))

// Swappable in tests.
export const deps = {
  gh: run('gh'),
  git: run('git'),
  // The worker API does not list projects: the orca CLI does.
  orca: run('orca'),
  // Optional. Orca's own notifications cannot say what a click does: drop this once they can (stablyai/orca#45868).
  notifier: run('terminal-notifier'),
  /** Downloads an image as a `data:` URL. Avatars are public: no token goes with it. */
  avatar: async (url: string, signal: AbortSignal): Promise<string> => {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
    const type = res.headers.get('content-type') ?? ''
    if (!res.ok || !type.startsWith('image/')) throw new Error(`avatar: ${res.status} ${type}`)
    return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`
  }
}

const invalid = (message: string) => Object.assign(new Error(message), { code: 'invalid_params' })

function validRepos(repos: unknown): string[] {
  if (!Array.isArray(repos) || !repos.length || repos.length > 100 || !repos.every(isRepo)) throw invalid('repos')
  return repos
}

function validPr(input: { repo: string; number: number } | null | undefined): [string, number] {
  const { repo, number } = input ?? {}
  if (!isRepo(repo)) throw invalid('repo')
  if (!Number.isInteger(number) || number! < 1 || number! > 2 ** 31 - 1) throw invalid('number')
  return [repo, number!]
}

function isAvatarUrl(url: unknown): url is string {
  return typeof url === 'string' && URL.canParse(url) && new URL(url).origin === 'https://avatars.githubusercontent.com'
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  stopping = new AbortController()
  // Before anything that writes a text.
  setLocale(await orca.storage.get('locale').catch((e) => orca.log(`language not read: ${e}`)))
  // A call ends with the worker, or when the board that asked closes.
  const until = (signal: AbortSignal) => AbortSignal.any([stopping.signal, signal])

  const logged = async <T>(name: string, signal: AbortSignal, work: Promise<T>): Promise<T> => {
    try {
      return await work
    } catch (e) {
      // The board cancels a list whenever its filters change: not a failure.
      if (!signal.aborted) orca.log(`${name} failed: ${e}`)
      throw e
    }
  }

  const watcher = createWatcher(orca, (args, signal) => deps.gh(args, signal), stopping.signal, (title, body) => deps.notifier([
    '-title', `PR Watch: ${title}`, '-message', body, '-activate', 'com.stablyai.orca',
    // A shell runs it: only text of ours. `plugin open` does not bring Orca forward; `-activate` does.
    '-execute', `export PATH=${PATH}; orca plugin open ${pluginKey(BOARD)} --editor ${quote(BOARD)}`
  ], stopping.signal))
  orca.panels.handle('locale.set', async (input) => {
    if (typeof input?.locale !== 'string' || input.locale.length > 200) throw invalid('locale')
    setLocale(input.locale)
    await orca.storage.set('locale', input.locale)
    await watcher.redraw()
    return null
  })
  orca.panels.handle('watch.list', () => watcher.list())
  orca.panels.handle('watch.start', async (input) => { await watcher.start(...validPr(input)); return null })
  orca.panels.handle('watch.stop', async (input) => { await watcher.stop(...validPr(input)); return null })
  orca.panels.handle('watch.interval', async (input) => { await watcher.setSeconds(...validPr(input), input.seconds); return null })

  const rebaser = createRebaser(orca, {
    gh: (args, signal) => deps.gh(args, signal), git: (args, signal) => deps.git(args, signal), orca: (args, signal) => deps.orca(args, signal)
  }, stopping.signal)
  orca.panels.handle('rebase.check', async (input, { signal }) => logged('rebase.check', signal, rebaser.check(...validPr(input), until(signal))))
  // Not tied to the board: closing it halfway would leave the result unknown.
  orca.panels.handle('rebase.run', async (input) => rebaser.run(...validPr(input), input.head))

  const actions = createActions((text) => orca.log(text), (args, signal) => deps.gh(args, signal), stopping.signal)
  orca.panels.handle('action.check', async (input, { signal }) => logged('action.check', signal, actions.check(...validPr(input), until(signal))))
  // Not tied to the board, as a rebase.
  orca.panels.handle('action.run', async (input) => { await actions.run(...validPr(input), input.action); return null })

  orca.panels.handle('repos.list', (_input, { signal }) =>
    logged('repos.list', signal, deps.orca(['repo', 'list', '--json'], until(signal)).then(parseRepos)))

  const findWorktree = async (input: { repo: string; number: number; branch: string | null }, signal: AbortSignal) => {
    const [repo, number] = validPr(input)
    return worktreeOf(await deps.orca(['worktree', 'list', '--limit', '1000', '--json'], signal), repo, number, input.branch)
  }
  orca.panels.handle('worktree.has', async (input, { signal }) =>
    logged('worktree.has', signal, findWorktree(input, until(signal)).then((id) => id !== null)))
  orca.panels.handle('worktree.open', async (input, { signal }) => {
    const id = await findWorktree(input, until(signal))
    if (!id) throw Object.assign(new Error(tr('Orca has no worktree for it now.')), { code: 'not_found' })
    await logged('worktree.open', signal, deps.orca(['worktree', 'activate', '--worktree', `id:${id}`], until(signal)))
    return null
  })

  orca.panels.handle('prs.list', async (input, { signal }) => {
    const { page, repos, query } = input ?? {}
    if (!Number.isInteger(page) || page < 0 || page >= MAX_PAGES) throw invalid('page')
    if (typeof query !== 'string' || query.length > 1000) throw invalid('query')
    return logged('prs.list', signal, deps.gh(listArgs(page, validRepos(repos), query), until(signal)).then(parseList))
  })

  orca.panels.handle('prs.distance', async (input, { signal }) => {
    if (!Array.isArray(input?.prs) || !input.prs.length || input.prs.length > PAGE_SIZE) throw invalid('prs')
    const prs = input.prs.map(validPr)
    return logged('prs.distance', signal, deps.gh(distanceArgs(prs), until(signal)).then((out) => parseDistance(out, prs.length)))
  })

  orca.panels.handle('prs.detail', async (input, { signal }) =>
    logged('prs.detail', signal, deps.gh(detailArgs(...validPr(input)), until(signal)).then(parseDetail)))

  orca.panels.handle('prs.files', async (input, { signal }) => {
    const [repo, number] = validPr(input)
    const { page } = input
    if (!Number.isInteger(page) || page < 0 || page >= MAX_FILE_PAGES) throw invalid('page')
    return logged('prs.files', signal, deps.gh(filesArgs(repo, number, page), until(signal)).then((out) => parseFiles(out, page)))
  })

  orca.panels.handle('filters.options', async (input, { signal }) =>
    logged('filters.options', signal, deps.gh(optionsArgs(validRepos(input?.repos)), until(signal)).then(parseOptions)))

  orca.panels.handle('avatars', async (input, { signal }) => {
    if (!Array.isArray(input?.urls)) throw invalid('urls')
    const urls = [...new Set(input.urls.filter(isAvatarUrl))].slice(0, 50)
    const images = await Promise.allSettled(urls.map((url) => deps.avatar(url, until(signal))))
    return Object.fromEntries(images.flatMap((image, i) => (image.status === 'fulfilled' ? [[urls[i], image.value]] : [])))
  })
}

export function deactivate(): void {
  stopping.abort()
}
