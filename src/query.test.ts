import { assert, test } from 'orca/testing'
import { isDraftOnly, peopleOf, searchOf, stateOf, valuesOf, withDraftOnly, withPeople, withState, withValues } from './query'

test('state: read from the text and replaced in it, keeping the rest', () => {
  assert.equal(stateOf('is:open x'), 'open')
  assert.equal(stateOf('is:closed -is:merged'), 'closed')
  assert.equal(stateOf('state:merged'), 'merged')
  assert.equal(stateOf('fix'), 'all')
  assert.equal(withState('is:open label:"needs work" fix', 'closed'), 'is:closed -is:merged label:"needs work" fix')
  assert.equal(withState('is:closed -is:merged fix', 'all'), 'fix')
  assert.equal(withState('is:open draft:true', 'merged'), 'is:merged')
})

test('people: mine, reviewing, everyone, or none of them', () => {
  assert.equal(peopleOf('is:open author:@me'), 'mine')
  assert.equal(peopleOf('review-requested:@me'), 'reviewing')
  assert.equal(peopleOf('is:open assignee:ana'), 'everyone')
  assert.equal(peopleOf('author:ana'), null)
  assert.equal(withPeople('is:open author:@me reviewed-by:bob', 'reviewing'), 'is:open review-requested:@me')
  assert.equal(withPeople('is:open author:@me', 'everyone'), 'is:open')
})

test('values: quoted when they hold spaces, removed with an empty one', () => {
  assert.equal(withValues('fix', 'label', ['bug', 'needs work']), 'fix label:bug label:"needs work"')
  assert.deepEqual(valuesOf('label:bug Label:"needs work" -label:no', 'label'), ['bug', 'needs work'])
  assert.equal(withValues('author:ana fix', 'author', ['']), 'fix')
  assert.equal(withValues('', 'label', ['a" OR "b']), 'label:"a OR b"')
})

test('draft only: on and off', () => {
  assert.equal(withDraftOnly('is:open', true), 'is:open draft:true')
  assert.ok(isDraftOnly('is:draft'))
  assert.equal(withDraftOnly('is:open is:draft', false), 'is:open')
})

test('search: an OR stays inside the repositories, and a typed order wins', () => {
  assert.equal(searchOf(['a/b'], 'author:x OR author:y sort:created-asc'), 'is:pr archived:false (repo:a/b) (author:x OR author:y) sort:created-asc')
  assert.equal(searchOf(['a/b', 'a/c'], ''), 'is:pr archived:false (repo:a/b OR repo:a/c) sort:created-desc')
})
