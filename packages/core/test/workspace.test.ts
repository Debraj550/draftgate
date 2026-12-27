import { symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { protectedGlobs, parseConfig } from '../src/config.js'
import { PathDenied, Workspace } from '../src/workspace.js'
import { useTool } from '../src/tools.js'
import { cleanups, makeRepo } from './helpers.js'

async function open(files: Record<string, string> = {}, extra: object = {}) {
  const repo = await makeRepo(files, extra)
  const workspace = await Workspace.open(repo)
  cleanups.push(() => workspace.close())
  workspace.protect(
    protectedGlobs(parseConfig((await workspace.readCommitted('draftgate.json')) ?? '')),
  )
  return { repo, workspace }
}

describe('Workspace', () => {
  it.each([
    '../outside.txt',
    'src/../../outside.txt',
    '..\\outside.txt',
    '/etc/passwd',
    'C:\\Windows\\win.ini',
    'C:evil.txt',
    '.git/config',
    '.GIT/config',
    '.git./config',
    'src/file.txt:stream',
    '.',
    'nul\0byte',
  ])('does not resolve %j', async (file) => {
    const { workspace } = await open()
    await expect(workspace.write(file, 'x')).rejects.toBeInstanceOf(PathDenied)
    await expect(workspace.read(file)).rejects.toBeInstanceOf(PathDenied)
  })

  it('does not follow a link out of the repository', async () => {
    const { repo, workspace } = await open()
    // A junction needs no special rights on Windows and is ignored as a type elsewhere.
    await symlink(repo, path.join(workspace.root, 'escape'), 'junction')
    await expect(workspace.read('escape/AGENTS.md')).rejects.toThrow('leads outside')
    await expect(workspace.write('escape/new/file.txt', 'x')).rejects.toThrow('leads outside')
  })

  it.each([
    'draftgate.json',
    'DraftGate.JSON',
    'AGENTS.md',
    '.gitignore',
    'src/.gitignore',
    '.github/workflows/ci.yml',
    'legal/terms.md',
  ])('lets the agent read but not write %s', async (file) => {
    const { workspace } = await open({ 'legal/terms.md': 'x' }, { protected: ['legal/**'] })
    await expect(workspace.write(file, 'x')).rejects.toThrow('is protected')
  })

  it('refuses ignored files, which would pass checks but be missing from the diff', async () => {
    const { workspace } = await open()
    await expect(workspace.write('dist/index.js', 'x')).rejects.toThrow('ignored by git')
  })

  it('restores a snapshot after files are changed, added and removed', async () => {
    const { workspace } = await open()
    await workspace.write('src/new.mjs', 'kept')
    const tree = await workspace.snapshot()
    await writeFile(path.join(workspace.root, 'src/new.mjs'), 'changed')
    await writeFile(path.join(workspace.root, 'stray.txt'), 'stray')

    await workspace.restore(tree)
    expect(await workspace.read('src/new.mjs')).toBe('kept')
    expect(await workspace.snapshot()).toBe(tree)
  })

  it('keeps line endings exactly as committed', async () => {
    const { workspace } = await open({ 'crlf.txt': 'one\r\ntwo\r\n' })
    expect(await workspace.read('crlf.txt')).toBe('one\r\ntwo\r\n')
    expect(await workspace.snapshot()).toBe(workspace.baseTree)
  })
})

describe('useTool', () => {
  const call = (name: string, input: unknown) => ({ id: '1', name, input })

  it('tells the model what was wrong instead of throwing', async () => {
    const { workspace } = await open({ 'twice.txt': 'a a' })
    const attempt = async (name: string, input: unknown) => {
      const { ok, content } = await useTool(call(name, input), workspace)
      expect(ok).toBe(false)
      return content
    }
    expect(await attempt('run_shell', {})).toContain('no tool called')
    expect(await attempt('constructor', {})).toContain('no tool called')
    expect(await attempt('read_file', { file: 'x' })).toContain('Invalid input')
    expect(await attempt('read_file', { path: 'missing.txt' })).toContain('does not exist')
    expect(await attempt('read_file', { path: 'src' })).toMatch(/folder|exist/)
    expect(await attempt('read_file', { path: '../x' })).toContain('outside')
    expect(await attempt('edit_file', { path: 'twice.txt', old_text: 'a', new_text: 'b' })).toContain('2 times')
  })

  it('edits text literally, even when it looks like a replacement pattern', async () => {
    const { workspace } = await open({ 'price.txt': 'cost: TODO' })
    await useTool(call('edit_file', { path: 'price.txt', old_text: 'TODO', new_text: '$& $1' }), workspace)
    expect(await workspace.read('price.txt')).toBe('cost: $& $1')
  })

  it('lists and searches files, including ones not committed yet', async () => {
    const { workspace } = await open()
    await workspace.write('src/fresh.mjs', '// needle\n')
    const list = await useTool(call('list_files', { folder: './src/' }), workspace)
    expect(list.content.split('\n')).toEqual(['src/fresh.mjs', 'src/total.mjs'])
    expect((await useTool(call('search', { text: 'NEEDLE' }), workspace)).content).toContain('src/fresh.mjs:1:')
    expect((await useTool(call('search', { text: '--not-a-flag' }), workspace)).content).toBe('No matches.')
  })
})
