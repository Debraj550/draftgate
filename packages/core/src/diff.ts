export type DiffLine = {
  kind: 'context' | 'add' | 'remove'
  text: string
  /** Line numbers on each side, or null where the line does not exist. */
  before: number | null
  after: number | null
}

export type Hunk = { header: string; lines: DiffLine[] }

export type FileDiff = {
  path: string
  status: 'added' | 'modified' | 'deleted'
  binary: boolean
  additions: number
  deletions: number
  hunks: Hunk[]
}

const hunkHeader = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

/** Parses `git diff --no-renames` output. Renames show as a delete and an add. */
export function parseDiff(patch: string): FileDiff[] {
  const files: FileDiff[] = []
  let file: FileDiff | undefined
  let hunk: Hunk | undefined
  let before = 0
  let after = 0

  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      file = {
        path: pathFromHeader(line),
        status: 'modified',
        binary: false,
        additions: 0,
        deletions: 0,
        hunks: [],
      }
      files.push(file)
      hunk = undefined
      continue
    }
    if (!file) continue

    const header = hunkHeader.exec(line)
    if (header) {
      before = Number(header[1])
      after = Number(header[2])
      hunk = { header: line, lines: [] }
      file.hunks.push(hunk)
      continue
    }

    if (!hunk) {
      if (line.startsWith('new file mode')) file.status = 'added'
      else if (line.startsWith('deleted file mode')) file.status = 'deleted'
      else if (line.startsWith('Binary files ')) file.binary = true
      continue
    }

    const text = line.slice(1)
    if (line.startsWith('+')) {
      hunk.lines.push({ kind: 'add', text, before: null, after: after++ })
      file.additions++
    } else if (line.startsWith('-')) {
      hunk.lines.push({ kind: 'remove', text, before: before++, after: null })
      file.deletions++
    } else if (line.startsWith(' ')) {
      hunk.lines.push({ kind: 'context', text, before: before++, after: after++ })
    }
    // "\ No newline at end of file" and the final empty string are skipped.
  }

  return files
}

/** With renames off, both halves of `a/<path> b/<path>` are the same path. */
function pathFromHeader(line: string) {
  const both = line.slice('diff --git '.length)
  const half = (both.length - 1) / 2
  return both.slice(0, half).replace(/^"?a\//, '').replace(/"$/, '')
}
