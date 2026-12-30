import { mock } from 'node:test'
import { assert, test } from 'orca/testing'
import { plural, setLocale, SPANISH, tr } from './i18n'
import { nextText } from './watch-view'

test('Spanish for any es locale, English for the rest', () => {
  for (const [locale, text] of [['es', 'Etiquetas:'], ['es-MX', 'Etiquetas:'], ['en-US', 'Labels:'], ['est', 'Labels:'], [null, 'Labels:']] as const) {
    setLocale(locale)
    assert.equal(tr('Labels:'), text)
  }
})

test('values go in as they are, and one is told from many', () => {
  setLocale('es')
  assert.equal(tr('{name} approved', { name: '{name} $&' }), '{name} $& aprobó')
  assert.equal(plural(1, '1 file', '{n} files'), '1 archivo')
  assert.equal(plural(0, '1 file', '{n} files'), '0 archivos')
  setLocale('en')
})

test('each translation has the same values as its text', () => {
  const values = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort()
  for (const [text, translated] of Object.entries(SPANISH)) assert.deepEqual(values(translated), values(text), text)
})

test('the countdown to the next check', () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T10:00:00Z') })
  try {
    assert.equal(nextText('2026-12-29T10:01:05Z'), 'Next in 1:05')
    assert.equal(nextText('2026-12-29T09:59:00Z'), 'Next in 0:00')
    assert.equal(nextText(null), 'Checking…')
  } finally {
    mock.timers.reset()
  }
})
