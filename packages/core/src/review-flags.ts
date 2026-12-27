import type { FileDiff } from './diff.js'

export type ReviewFlag = {
  kind: 'tests-weakened' | 'check-silenced' | 'hidden-text' | 'dependencies' | 'binary'
  path: string
  line: number | null
  message: string
}

const testFile = /(^|\/)(__tests__|tests?|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.(go|py)$/i
const skipped = /\b(?:it|test|describe)\.(?:skip|only|todo)\b|\bx(?:it|describe)\s*\(|@pytest\.mark\.skip|\bt\.Skip\(/
const assertion = /\b(?:expect|assert)\w*\b/
const silenced = /eslint-disable|@ts-(?:ignore|expect-error|nocheck)|#\s*(?:noqa|type:\s*ignore)|prettier-ignore/
// Characters that reorder or hide text, so code can read differently from what runs.
const hidden = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/
const manifest = /(^|\/)(package\.json|pyproject\.toml|requirements[^/]*\.txt|go\.mod|Cargo\.toml)$/

/**
 * Points a reviewer at ways a change can turn checks green without being right.
 * These are hints for a person, not a gate: each one can be legitimate.
 */
export function findReviewFlags(files: FileDiff[]): ReviewFlag[] {
  const flags: ReviewFlag[] = []

  for (const file of files) {
    const { path } = file
    const lines = file.hunks.flatMap((hunk) => hunk.lines)
    const isTest = testFile.test(path)

    if (file.binary) {
      flags.push({ kind: 'binary', path, line: null, message: 'Binary file, not shown in the diff' })
    }
    if (isTest && file.status === 'deleted') {
      flags.push({ kind: 'tests-weakened', path, line: null, message: 'Test file deleted' })
    } else if (isTest) {
      const count = (kind: 'add' | 'remove') =>
        lines.filter((l) => l.kind === kind && assertion.test(l.text)).length
      const lost = count('remove') - count('add')
      if (lost > 0) {
        flags.push({
          kind: 'tests-weakened',
          path,
          line: null,
          message: `${lost} fewer ${lost === 1 ? 'assertion' : 'assertions'} than before`,
        })
      }
    }
    if (manifest.test(path)) {
      flags.push({
        kind: 'dependencies',
        path,
        line: null,
        message: 'Dependencies or scripts changed',
      })
    }
    for (const line of lines) {
      if (line.kind !== 'add') continue
      if (isTest && skipped.test(line.text)) {
        flags.push({ kind: 'tests-weakened', path, line: line.after, message: 'Test skipped or isolated' })
      }
      if (hidden.test(line.text)) {
        flags.push({ kind: 'hidden-text', path, line: line.after, message: 'Contains invisible characters' })
      }
      if (silenced.test(line.text)) {
        flags.push({ kind: 'check-silenced', path, line: line.after, message: 'A check is turned off here' })
      }
    }
  }

  return flags
}
