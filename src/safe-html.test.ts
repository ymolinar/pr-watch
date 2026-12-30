import { assert, test } from 'orca/testing'
import { diffLines } from './diff'
import { rebuild } from './safe-html'

// Just enough of a DOM: the tests run in plain Node.
type Fake = { nodeType: number; localName: string; childNodes: Fake[]; textContent: string; getAttribute(n: string): string | null; hasAttribute(n: string): boolean }
const text = (textContent: string) => ({ nodeType: 3, textContent }) as Fake
const node = (localName: string, attrs: Record<string, string> = {}, ...childNodes: Fake[]) =>
  ({ nodeType: 1, localName, childNodes, getAttribute: (n: string) => attrs[n] ?? null, hasAttribute: (n: string) => n in attrs }) as Fake

type Made = Record<string, unknown> & { tag: string; children: (Made | string)[] }
Object.assign(globalThis, { document: { createElement: (tag: string) => {
  const children: unknown[] = []
  return { tag, children, setAttribute() {}, append: (...added: unknown[]) => children.push(...added) }
} } })
const show = (made: Made | string): string => (typeof made === 'string' ? made : `<${made.tag}>${made.children.map(show).join('')}</${made.tag}>`)
const build = (nodes: Fake[], open: (url: string) => void = () => {}) => rebuild(nodes as unknown as Node[], open) as unknown as (Made | string)[]

test('html: keeps the text elements, unwraps the unknown, drops what could act', () => {
  const made = build([
    node('p', { onclick: 'x()', style: 'position:fixed' }, text('a'), node('g-emoji', {}, text('b')), node('strong', {}, text('c'))),
    node('script', {}, text('x()')), node('iframe', { src: 'https://evil.test' }), node('svg', { onload: 'x()' }), node('form', {}, node('button', {}, text('go')), text('d')),
    node('input', { type: 'text' }), node('input', { type: 'checkbox', checked: '' })
  ])
  assert.equal(made.map(show).join(''), '<p>ab<strong>c</strong></p>d<input></input>')
  assert.deepEqual(Object.keys(made[0] as Made).filter((key) => /click|style/.test(key)), [])
  assert.equal((made[2] as Made).disabled, true)
})

test('html: only http(s) links open, and none is a real one', () => {
  const opened: string[] = []
  const links = ['https://a.test/x', '/acme/app', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '#note', '']
  const made = build(links.map((href) => node('a', { href }, text('t'))), (url) => opened.push(url))
  for (const one of made) if (typeof one !== 'string') (one.onclick as () => void)()
  assert.deepEqual(opened, ['https://a.test/x', 'https://github.com/acme/app'])
  assert.ok(made.every((one) => typeof one === 'string' || !('href' in one)))
})

test('html: a picture becomes a link, or its words inside another link', () => {
  const img = node('img', { src: 'https://i.test/1.png', alt: 'shot' })
  assert.equal(build([img]).map(show).join(''), '<a>🖼 shot</a>')
  assert.equal(build([node('a', { href: 'https://a.test' }, img)]).map(show).join(''), '<a>shot</a>')
})

test('diff: numbers each side from its header', () => {
  assert.deepEqual(diffLines('@@ -10,2 +20,3 @@ def x\n a\n-b\n+c\n+-d\n\\ No newline at end of file\n@@ -1 +1 @@\n-e'), [
    { kind: 'hunk', text: '@@ -10,2 +20,3 @@ def x' },
    { kind: 'same', old: 10, new: 20, text: ' a' }, { kind: 'del', old: 11, text: '-b' },
    { kind: 'add', new: 21, text: '+c' }, { kind: 'add', new: 22, text: '+-d' },
    { kind: 'note', text: '\\ No newline at end of file' },
    { kind: 'hunk', text: '@@ -1 +1 @@' }, { kind: 'del', old: 1, text: '-e' }
  ])
  assert.deepEqual(diffLines('+c'), [{ kind: 'add', new: undefined, text: '+c' }])
})
