// The search text is the only filter state, as in Orca's Tasks view: the toolbar reads and rewrites its terms.

export const DEFAULT_QUERY = 'is:open author:@me'

export const STATES = ['open', 'merged', 'closed', 'all'] as const
export type State = (typeof STATES)[number]
export const PEOPLE = ['everyone', 'mine', 'reviewing'] as const
export type People = (typeof PEOPLE)[number]
export type Field = 'author' | 'assignee' | 'label' | 'review-requested' | 'reviewed-by'

// A quoted part may hold spaces: label:"needs work".
const terms = (query: string): string[] => query.match(/(?:"[^"]*"?|[^\s"])+/g) ?? []
const isField = (term: string, field: Field) => term.toLowerCase().startsWith(`${field}:`)
const term = (field: Field, value: string) => `${field}:${/\s/.test(value) ? `"${value}"` : value}`

export function valuesOf(query: string, field: Field): string[] {
  return terms(query).filter((t) => isField(t, field)).map((t) => t.slice(field.length + 1).replaceAll('"', '')).filter(Boolean)
}

/** Puts `values` in place of every term of `field`; the other terms stay as they were typed. */
export function withValues(query: string, field: Field, values: string[]): string {
  const clean = values.map((v) => v.replaceAll('"', '').trim()).filter(Boolean)
  return [...terms(query).filter((t) => !isField(t, field)), ...clean.map((v) => term(field, v))].join(' ')
}

const STATE_TERM = /^(-?is:(open|closed|merged)|state:\S*)$/i
const DRAFT_TERM = /^(draft:true|is:draft)$/i

export function stateOf(query: string): State {
  const has = new Set(terms(query).map((t) => t.toLowerCase().replace(/^state:/, 'is:')))
  return has.has('is:merged') ? 'merged' : has.has('is:closed') ? 'closed' : has.has('is:open') ? 'open' : 'all'
}

export function withState(query: string, state: State): string {
  // GitHub counts a merged PR as closed. Only an open PR is worth filtering by draft.
  const added = { open: ['is:open'], merged: ['is:merged'], closed: ['is:closed', '-is:merged'], all: [] }[state]
  return [...added, ...terms(query).filter((t) => !STATE_TERM.test(t) && (state === 'open' || !DRAFT_TERM.test(t)))].join(' ')
}

export const isDraftOnly = (query: string): boolean => terms(query).some((t) => DRAFT_TERM.test(t))

export function withDraftOnly(query: string, on: boolean): string {
  return [...terms(query).filter((t) => !DRAFT_TERM.test(t)), ...(on ? ['draft:true'] : [])].join(' ')
}

/** Null when the text asks for people in some other way. */
export function peopleOf(query: string): People | null {
  const found = (['author', 'review-requested', 'reviewed-by'] as const).flatMap((f) => valuesOf(query, f).map((v) => `${f}:${v.toLowerCase()}`)).join(' ')
  return found === '' ? 'everyone' : found === 'author:@me' ? 'mine' : found === 'review-requested:@me' ? 'reviewing' : null
}

export function withPeople(query: string, people: People): string {
  const rest = withValues(withValues(query, 'author', people === 'mine' ? ['@me'] : []), 'reviewed-by', [])
  return withValues(rest, 'review-requested', people === 'reviewing' ? ['@me'] : [])
}

/** The whole GitHub search. Needs the ISSUE_ADVANCED type: with the plain one any OR finds nothing. */
export function searchOf(repos: string[], query: string): string {
  const isSort = (t: string) => /^sort:/i.test(t)
  const typed = terms(query)
  const sort = typed.find(isSort) ?? 'sort:created-desc'
  const text = typed.filter((t) => !isSort(t)).join(' ')
  // Grouped, so that an OR the person types stays inside the chosen repositories.
  return ['is:pr archived:false', `(${repos.map((r) => `repo:${r}`).join(' OR ')})`, /(^|\s)OR(\s|$)/.test(text) ? `(${text})` : text, sort].filter(Boolean).join(' ')
}
