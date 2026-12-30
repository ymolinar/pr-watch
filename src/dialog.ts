// The dialog of whatever writes to GitHub: it asks first, and stays until there is an answer.
import { button, el, icon } from './dom'

export const DIALOG_CSS = `
.dialog { width: min(620px, calc(100vw - 32px)); max-height: 85vh; overflow: auto; padding: 20px; border: 1px solid var(--orca-border); border-radius: 10px; background: var(--orca-popover, var(--orca-background)); color: inherit; box-shadow: 0 8px 24px #0004; overflow-wrap: anywhere }
.dialog::backdrop { background: #0006 }
.dialog h2 { margin: 0 0 12px; font-size: 15px }
.dialog p { margin: 12px 0 }
.dialog dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 0 }
.dialog dl + dl { margin-top: 6px }
.dialog dt { color: var(--orca-muted-foreground) }
.dialog dd { margin: 0 }
.dialog code, .dialog pre { font-family: var(--orca-font-mono, ui-monospace, monospace); font-size: 12px; user-select: text }
.dialog pre { margin: 8px 0; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; white-space: pre-wrap }
.dialog .warning { color: var(--warning) }
.dialog .danger { color: var(--orca-destructive) }
.dialog footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px }
.dialog footer button { height: 30px; padding: 0 12px; border: 1px solid var(--line); border-radius: 6px }
.dialog footer button:hover:enabled { background: var(--orca-muted) }
.dialog footer .go { border-color: transparent; background: var(--orca-primary); color: var(--orca-primary-foreground) }
.dialog footer .go:hover:enabled { background: var(--orca-primary); opacity: .9 }
.dialog textarea, .dialog select { width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; color: inherit; background: var(--orca-background); font: inherit }
.dialog textarea { min-height: 120px; resize: vertical }
.dialog textarea:focus-visible, .dialog select:focus-visible { outline: 2px solid var(--orca-ring) }
.dialog .field { display: grid; gap: 4px; margin: 12px 0 }
.dialog .choices { display: grid; gap: 8px; max-height: 45vh; overflow: auto }
.dialog .choices label { display: flex; align-items: center; gap: 8px }`

export const facts = (...rows: [string, string | Node][]) => el('dl', '', ...rows.flatMap(([name, value]) => [el('dt', '', name), el('dd', '', value)]))
export const code = (text: string) => el('code', '', text)
export const waiting = (text: string) => el('p', 'muted', icon('loading'), ` ${text}`)

export type Dialog = {
  /** Aborts when it closes. */
  signal: AbortSignal
  /** While it is true only an answer closes it: leaving would hide how it ended. */
  busy: boolean
  /** Whether Escape would lose something; the buttons still close it. */
  keep: () => boolean
  draw(content: Node[], ...buttons: HTMLElement[]): void
  closeButton(text: string): HTMLElement
  close(): void
}

export function openDialog(title: string): Dialog {
  const leaving = new AbortController()
  let closing = false
  const body = el('div')
  body.setAttribute('aria-live', 'polite')
  const footer = el('footer')
  const heading = el('h2', '', title)
  heading.id = 'dialog-title'
  const node = el('dialog', 'dialog', heading, body, footer) as HTMLDialogElement
  node.setAttribute('aria-labelledby', heading.id)
  const held = () => !closing && (dialog.busy || dialog.keep())
  node.oncancel = (event) => { if (held()) event.preventDefault() }
  node.onclose = () => {
    // The browser may close it all the same.
    if (held()) return node.showModal()
    leaving.abort()
    node.remove()
  }
  const dialog: Dialog = {
    signal: leaving.signal,
    busy: false,
    keep: () => false,
    draw(content, ...buttons) {
      body.replaceChildren(...content)
      footer.replaceChildren(...buttons)
      // The safe one: Enter must not write by itself.
      buttons[0]?.focus()
    },
    closeButton: (text) => button(text, () => dialog.close(), text),
    close() {
      closing = true
      node.close()
    }
  }
  document.body.append(node)
  node.showModal()
  return dialog
}
