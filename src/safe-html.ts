// Other people's Markdown, as GitHub renders it, rebuilt node by node: only these elements, none of their attributes.
import { el } from './dom'

const KEEP = new Set(['p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'del', 's', 'ins', 'sup', 'sub',
  'kbd', 'code', 'pre', 'blockquote', 'div', 'details', 'summary', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'dl', 'dt', 'dd'])
// Gone with what they hold. Any other element leaves its content in its place.
const DROP = new Set(['script', 'style', 'template', 'noscript', 'svg', 'math', 'iframe', 'object', 'embed', 'button', 'select', 'textarea', 'title'])

function webUrl(href: string | null): string | null {
  // `#note` points inside GitHub's page, which is not here.
  if (!href || href.startsWith('#') || !URL.canParse(href, 'https://github.com')) return null
  const url = new URL(href, 'https://github.com')
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
}

/** Not a real link, so that nothing can take the frame to another page. */
function link(url: string, open: (url: string) => void, content: (Node | string)[]): HTMLElement {
  const node = el('a', '', ...content)
  node.setAttribute('role', 'link')
  node.tabIndex = 0
  node.title = url
  node.onclick = () => open(url)
  node.onkeydown = (event) => { if (event.key === 'Enter') open(url) }
  return node
}

export function rebuild(nodes: Iterable<Node>, open: (url: string) => void, inLink = false): (Node | string)[] {
  return [...nodes].flatMap((node): (Node | string)[] => {
    if (node.nodeType === 3) return [node.textContent ?? '']
    if (node.nodeType !== 1) return []
    const from = node as Element
    const tag = from.localName
    if (DROP.has(tag)) return []
    if (tag === 'input') {
      if (from.getAttribute('type') !== 'checkbox') return []
      const box = el('input') as HTMLInputElement
      box.type = 'checkbox'
      box.disabled = true
      box.checked = from.hasAttribute('checked')
      return [box]
    }
    if (tag === 'img' || tag === 'video') {
      // The frame has no network: a picture is a link to it.
      const name = from.getAttribute('alt') || (tag === 'img' ? 'image' : 'video')
      const url = webUrl(from.getAttribute('src'))
      return [url && !inLink ? link(url, open, [`🖼 ${name}`]) : name]
    }
    const url = tag === 'a' && !inLink ? webUrl(from.getAttribute('href')) : null
    const content = rebuild(from.childNodes, open, inLink || url !== null)
    if (url) return [link(url, open, content)]
    if (!KEEP.has(tag)) return content
    const alert = tag === 'div' && from.getAttribute('class')?.split(' ').includes('markdown-alert')
    const made = el(alert ? 'blockquote' : tag, '', ...content)
    const first = tag === 'ol' ? Number(from.getAttribute('start')) : 0
    if (Number.isInteger(first) && first > 1) (made as HTMLOListElement).start = first
    if (tag === 'details' && from.hasAttribute('open')) (made as HTMLDetailsElement).open = true
    return [made]
  })
}

/** `open` receives the http(s) links pressed. */
export function safeHtml(html: string, open: (url: string) => void): HTMLElement {
  // A parsed document is inert: it runs no scripts and loads nothing. Only what `rebuild` makes reaches the page.
  return el('div', 'markdown', ...rebuild(new DOMParser().parseFromString(html, 'text/html').body.childNodes, open))
}
