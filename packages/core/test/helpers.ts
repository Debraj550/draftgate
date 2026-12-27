import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll } from 'vitest'
import { git } from '../src/git.js'

const node = process.execPath

// Tests run at the same time, so clean up together once all of them are done.
export const cleanups: (() => Promise<unknown>)[] = []
afterAll(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup()
}, 60_000)

/** Passes when total.mjs exports a function that returns 6 for [1, 2, 3]. */
export const sumCheck = {
  name: 'test',
  command: node,
  args: [
    '--input-type=module',
    '-e',
    `const { total } = await import('./src/total.mjs')
     if (total([1, 2, 3]) !== 6) { console.error('expected 6, got ' + total([1, 2, 3])); process.exit(1) }`,
  ],
}

export const broken = 'export const total = (xs) => xs.length\n'
export const fixed = 'export const total = (xs) => xs.reduce((a, b) => a + b, 0)\n'

/** Starting git is slow on Windows, so set up one empty repository and copy it. */
let template: Promise<string> | undefined
const emptyGitFolder = () =>
  (template ??= (async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftgate-template-'))
    await git(dir, 'init', '-q', '-b', 'main')
    await git(dir, 'config', 'user.name', 'Test')
    await git(dir, 'config', 'user.email', 'test@example.com')
    process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
    return path.join(dir, '.git')
  })())

/** A real git repository in a temporary folder, removed after the test. */
export async function makeRepo(files: Record<string, string> = {}, config: object = {}) {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'draftgate-test-')))
  cleanups.push(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

  const all: Record<string, string> = {
    'AGENTS.md': 'Keep it simple.\n',
    '.gitignore': 'dist\n',
    'src/total.mjs': broken,
    'draftgate.json': JSON.stringify({ checks: [sumCheck], ...config }),
    ...files,
  }
  for (const [file, content] of Object.entries(all)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true })
    await writeFile(path.join(dir, file), content)
  }
  await cp(await emptyGitFolder(), path.join(dir, '.git'), { recursive: true })
  await git(dir, 'add', '-A')
  await git(dir, 'commit', '-q', '-m', 'start')
  return dir
}

export const write = (path: string, content: string) => ({ tool: 'write_file', input: { path, content } })
