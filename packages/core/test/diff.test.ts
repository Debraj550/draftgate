import { describe, expect, it } from 'vitest'
import { findReviewFlags } from '../src/review-flags.js'
import { Workspace } from '../src/workspace.js'
import { cleanups, makeRepo } from './helpers.js'

/** Uses git's real output, so these also catch a change in its format. */
async function diffOf(before: Record<string, string>, after: Record<string, string>) {
  const workspace = await Workspace.open(await makeRepo(before))
  cleanups.push(() => workspace.close())
  for (const [file, content] of Object.entries(after)) await workspace.write(file, content)
  return workspace.diff(await workspace.snapshot())
}

const flagsOf = async (before: Record<string, string>, after: Record<string, string>) =>
  findReviewFlags(await diffOf(before, after)).map(({ kind, line }) => [kind, line])

describe('parseDiff', () => {
  it('numbers lines on both sides', async () => {
    const [file] = await diffOf({ 'a.txt': 'one\ntwo\nthree\n' }, { 'a.txt': 'one\n2\nthree\nfour\n' })
    expect(file).toMatchObject({ path: 'a.txt', status: 'modified', additions: 2, deletions: 1 })
    expect(file?.hunks[0]?.lines).toEqual([
      { kind: 'context', text: 'one', before: 1, after: 1 },
      { kind: 'remove', text: 'two', before: 2, after: null },
      { kind: 'add', text: '2', before: null, after: 2 },
      { kind: 'context', text: 'three', before: 3, after: 3 },
      { kind: 'add', text: 'four', before: null, after: 4 },
    ])
  })

  it('handles new files, spaces and accents in names, and lines that look like headers', async () => {
    const files = await diffOf(
      { 'notes.sql': 'keep\n-- old comment\n' },
      { 'notes.sql': 'keep\n++ odd\n', 'my café/new file.txt': 'hi' },
    )
    expect(files.map(({ path, status }) => [path, status])).toEqual([
      ['my café/new file.txt', 'added'],
      ['notes.sql', 'modified'],
    ])
    expect(files[1]).toMatchObject({ additions: 1, deletions: 1 })
    expect(files[1]?.hunks[0]?.lines.map(({ text }) => text)).toEqual(['keep', '-- old comment', '++ odd'])
  })
})

describe('findReviewFlags', () => {
  const test = "it('adds', () => {\n  expect(1).toBe(1)\n  expect(2).toBe(2)\n})\n"

  it('points out skipped tests and lost assertions', async () => {
    expect(await flagsOf({ 'a.test.ts': test }, { 'a.test.ts': test.replace("it('", "it.skip('") })).toEqual([
      ['tests-weakened', 1],
    ])
    expect(
      await flagsOf({ 'a.test.ts': test }, { 'a.test.ts': test.replace('  expect(2).toBe(2)\n', '') }),
    ).toEqual([['tests-weakened', null]])
  })

  it('points out silenced checks and dependency changes', async () => {
    expect(await flagsOf({ 'a.ts': 'x\n' }, { 'a.ts': 'x\n// @ts-expect-error\ny\n' })).toEqual([
      ['check-silenced', 2],
    ])
    expect(await flagsOf({ 'package.json': '{}\n' }, { 'package.json': '{"a":1}\n' })).toEqual([
      ['dependencies', null],
    ])
  })

  it('points out characters a reviewer cannot see', async () => {
    expect(await flagsOf({ 'a.ts': 'x\n' }, { 'a.ts': 'x\nif (admin\u202e) {}\n' })).toEqual([['hidden-text', 2]])
  })

  it('stays quiet about an ordinary change with more tests', async () => {
    expect(
      await flagsOf({ 'a.ts': 'x\n', 'a.test.ts': test }, { 'a.ts': 'y\n', 'a.test.ts': `${test}${test}` }),
    ).toEqual([])
  })
})
