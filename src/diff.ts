export type DiffLine = { kind: 'hunk' | 'add' | 'del' | 'same' | 'note'; old?: number; new?: number; text: string }

/** The lines of a patch, numbered from its `@@` headers; without one they go unnumbered. */
export function diffLines(patch: string): DiffLine[] {
  let before = NaN
  let after = NaN
  const at = (n: number) => (Number.isNaN(n) ? undefined : n)
  return patch.split('\n').map((text) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text)
    if (hunk) {
      before = Number(hunk[1])
      after = Number(hunk[2])
      return { kind: 'hunk', text }
    }
    if (text.startsWith('+')) return { kind: 'add', new: at(after++), text }
    if (text.startsWith('-')) return { kind: 'del', old: at(before++), text }
    if (text.startsWith('\\')) return { kind: 'note', text }
    return { kind: 'same', old: at(before++), new: at(after++), text }
  })
}
