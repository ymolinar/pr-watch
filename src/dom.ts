// Pieces both views draw with. Text goes in as text nodes, never as HTML.
import { languageNow, tr } from './i18n'
import type { Pill, Tone } from './protocol'

export const ICONS = {
  pr: 'M6 9v12M13 6h3a2 2 0 0 1 2 2v7M21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  draft: 'M6 9v12M18 6V5M18 11v-1M21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  merge: 'M6 21V9a9 9 0 0 0 9 9M21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  closed: 'M6 9v12M21 3l-6 6M21 9l-6-6M18 11.5V15M21 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  refresh: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5',
  external: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  copy: 'M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2',
  files: 'M15 2H9a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V7zM15 2v5h5M4 7v13a2 2 0 0 0 2 2h10',
  success: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 12l2 2 4-4',
  danger: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 8v4M12 16h.01',
  warning: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6h4',
  neutral: 'M5 12h14',
  back: 'm15 18-6-6 6-6',
  loading: 'M21 12a9 9 0 1 1-6.219-8.56'
} satisfies Record<Tone | 'pr' | 'draft' | 'merge' | 'closed' | 'refresh' | 'external' | 'copy' | 'files' | 'back' | 'loading', string>

/** The state of a PR in words. */
export const KINDS = { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed' } as const

export function el(tag: string, className = '', ...children: (Node | string)[]): HTMLElement {
  const node = document.createElement(tag)
  node.className = className
  node.append(...children)
  return node
}

export function icon(name: keyof typeof ICONS): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  if (name === 'loading') svg.classList.add('spin')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', ICONS[name])
  svg.append(path)
  return svg
}

export function button(label: string, onClick: () => void, ...children: (Node | string)[]): HTMLButtonElement {
  const node = el('button', '', ...children) as HTMLButtonElement
  node.type = 'button'
  node.setAttribute('aria-label', label)
  node.onclick = onClick
  return node
}

export function pill({ label, tone }: Pill, name: keyof typeof ICONS): HTMLElement {
  const node = el('span', `pill ${tone}`, icon(name), el('span', '', label))
  node.title = label
  return node
}

export function ago(iso: string): string {
  const format = new Intl.RelativeTimeFormat(languageNow(), { numeric: 'auto' })
  const minutes = Math.round((Date.parse(iso) - Date.now()) / 60000)
  if (minutes > -60) return format.format(Math.min(0, minutes), 'minute')
  const hours = Math.round(minutes / 60)
  if (hours > -24) return format.format(hours, 'hour')
  const days = Math.round(hours / 24)
  if (days > -30) return format.format(days, 'day')
  return days > -365 ? format.format(Math.round(days / 30), 'month') : format.format(Math.round(days / 365), 'year')
}

export const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

export const prUrl = (pr: { repo: string; number: number }) => `https://github.com/${pr.repo}/pull/${pr.number}`

/** Needs a click or key press. The sandboxed frame may not use `navigator.clipboard`, so the old command it is. */
export function copyText(text: string): void {
  let copied = false
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    event.clipboardData?.setData('text/plain', text)
    copied = !!event.clipboardData
  }
  document.addEventListener('copy', onCopy, true)
  const done = document.execCommand('copy')
  document.removeEventListener('copy', onCopy, true)
  if (!done || !copied) throw new Error(tr('the clipboard is not available'))
}

/** Needs a click or key press; Orca asks before a host the person has not allowed. */
export async function openExternal(url: string): Promise<void> {
  if (!orca.shell) throw new Error(tr('this Orca cannot open links from here'))
  const { reason } = await orca.shell.openExternal(url)
  if (reason === 'consent-unavailable') throw new Error(tr('Orca could not ask for confirmation'))
}

/** `data:` URLs by avatar URL. */
const avatars = new Map<string, string>()

/** The initials, until `loadAvatars` puts the image in their place. */
export function avatar(login: string, url: string | null): HTMLElement {
  const data = url && avatars.get(url)
  if (data) return image(data)
  const node = el('span', 'avatar', login.slice(0, 2).toUpperCase())
  node.setAttribute('aria-hidden', 'true')
  if (url) node.dataset.avatar = url
  return node
}

function image(data: string): HTMLElement {
  const img = el('img', 'avatar') as HTMLImageElement
  img.src = data
  img.alt = ''
  return img
}

/** Brings the images of the avatars on the page. Those that fail stay as initials. */
export async function loadAvatars(): Promise<void> {
  const waiting = () => [...document.querySelectorAll<HTMLElement>('[data-avatar]')]
  const urls = [...new Set(waiting().map((node) => node.dataset.avatar!))]
  // The worker takes 50 at a time.
  for (let i = 0; i < urls.length; i += 50) {
    try {
      for (const [url, data] of Object.entries(await orca.plugin.request('avatars', { urls: urls.slice(i, i + 50) }))) avatars.set(url, data)
    } catch {
      return
    }
    for (const node of waiting()) {
      const data = avatars.get(node.dataset.avatar!)
      if (data) node.replaceWith(image(data))
    }
  }
}
