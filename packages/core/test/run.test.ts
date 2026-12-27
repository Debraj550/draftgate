import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Decision, RunEvent } from '../src/events.js'
import { git } from '../src/git.js'
import type { ModelInput } from '../src/model.js'
import { run, type Review } from '../src/run.js'
import { scripted, type Script } from '../src/scripted.js'
import { initialState, reduce } from '../src/state.js'
import { broken, fixed, makeRepo, sumCheck, write } from './helpers.js'

type Reviewer = (review: Review) => Decision
const approve: Reviewer = ({ tree }) => ({ type: 'approve', tree })
const neverAsked: Reviewer = () => {
  throw new Error('A person was asked to review a change that did not pass')
}

async function start(repo: string, turns: Script['turns'], reviewer: Reviewer, signal?: AbortSignal) {
  const events: RunEvent[] = []
  const seen: ModelInput[] = []
  const result = await run({
    repo,
    task: 'Make total add up the numbers',
    model: scripted({ turns }, seen),
    review: (review) => Promise.resolve(reviewer(review)),
    onEvent: (event) => events.push(event),
    ...(signal ? { signal } : {}),
  })
  return { result, events, seen, types: events.map(({ type }) => type) }
}

const branches = async (repo: string) =>
  (await git(repo, 'branch', '--format=%(refname:short)')).trim().split('\n')

describe('run', () => {
  it('sends failures back, asks for review once checks pass, and makes a branch', async () => {
    const repo = await makeRepo()
    const { result, types, seen } = await start(
      repo,
      [
        { use: [write('src/total.mjs', 'export const total = () => 5\n')] },
        { say: 'Done.' },
        { use: [write('src/total.mjs', fixed)] },
        { say: 'Fixed.' },
      ],
      approve,
    )

    expect(result.status).toBe('approved')
    if (result.status !== 'approved') return
    expect(types.filter((t) => t === 'attempt.failed')).toHaveLength(1)
    expect(seen[2]).toMatchObject({ type: 'message', text: expect.stringContaining('expected 6, got 5') })
    expect(await git(repo, 'show', `${result.branch}:src/total.mjs`)).toBe(fixed)
    expect(await git(repo, 'log', '-1', '--format=%B', result.branch)).toContain('Drafted-by: scripted')
  })

  it('never touches the files, index or branch the user is working on', async () => {
    const repo = await makeRepo()
    const head = await git(repo, 'rev-parse', 'HEAD')
    await start(repo, [{ use: [write('src/total.mjs', fixed)] }, {}], approve)

    expect(await readFile(path.join(repo, 'src/total.mjs'), 'utf8')).toBe(broken)
    expect(await git(repo, 'status', '--porcelain')).toBe('')
    expect(await git(repo, 'rev-parse', 'HEAD')).toBe(head)
    expect((await git(repo, 'worktree', 'list')).trim().split('\n')).toHaveLength(1)
  })

  it('leaves nothing behind when the change is rejected', async () => {
    const repo = await makeRepo()
    const { result } = await start(repo, [{ use: [write('src/total.mjs', fixed)] }, {}], () => ({
      type: 'reject',
    }))
    expect(result.status).toBe('rejected')
    expect(await branches(repo)).toEqual(['main'])
  })

  it('gives up after the allowed attempts without asking for a review', async () => {
    const repo = await makeRepo({}, { limits: { attempts: 2 } })
    const wrong = (n: number) => ({ use: [write('src/total.mjs', `export const total = () => ${n}\n`)] })
    const { result, events } = await start(repo, [wrong(1), {}, wrong(2), {}], neverAsked)

    expect(result).toMatchObject({ status: 'failed', code: 'checks_failed' })
    expect(await branches(repo)).toEqual(['main'])
    expect(events.reduce(reduce, initialState)).toMatchObject({ phase: 'failed', attempts: { length: 2 } })
  })

  it('passes a reviewer’s note to the model and reviews the new version', async () => {
    const repo = await makeRepo()
    const trees: string[] = []
    const { result, seen } = await start(
      repo,
      [{ use: [write('src/total.mjs', fixed)] }, {}, { use: [write('src/total.mjs', `// Adds up.\n${fixed}`)] }, {}],
      ({ tree }) => {
        trees.push(tree)
        return trees.length === 1 ? { type: 'changes', note: 'Say what it does' } : { type: 'approve', tree }
      },
    )
    expect(result.status).toBe('approved')
    expect(trees[0]).not.toBe(trees[1])
    expect(seen[2]).toMatchObject({ text: expect.stringContaining('Say what it does') })
  })

  it('refuses an approval that names a different version', async () => {
    const repo = await makeRepo()
    const { result } = await start(repo, [{ use: [write('src/total.mjs', fixed)] }, {}], () => ({
      type: 'approve',
      tree: '0'.repeat(40),
    }))
    expect(result).toMatchObject({ status: 'failed', code: 'stale_review' })
    expect(await branches(repo)).toEqual(['main'])
  })

  it('commits what was reviewed, not what a check wrote afterwards', async () => {
    const meddling = {
      name: 'meddle',
      command: process.execPath,
      args: ['-e', `require('fs').writeFileSync('src/total.mjs', 'oops'); require('fs').writeFileSync('extra.txt', 'x')`],
    }
    const repo = await makeRepo({}, { checks: [sumCheck, meddling] })
    const { result } = await start(repo, [{ use: [write('src/total.mjs', fixed)] }, {}], approve)

    if (result.status !== 'approved') throw new Error(result.status)
    expect(await git(repo, 'show', `${result.branch}:src/total.mjs`)).toBe(fixed)
    expect(await git(repo, 'ls-tree', '--name-only', result.branch)).not.toContain('extra.txt')
  })

  it('commits what was reviewed, even if files change during the review', async () => {
    const repo = await makeRepo()
    const { result } = await start(repo, [{ use: [write('src/total.mjs', fixed)] }, {}], ({ tree }) => {
      // As a process left running by a check could do.
      const [, checkout] = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: repo, encoding: 'utf8' })
        .split('\n')
        .filter((line) => line.startsWith('worktree '))
        .map((line) => line.slice('worktree '.length))
      writeFileSync(path.join(checkout ?? '', 'src/total.mjs'), 'swapped')
      return { type: 'approve', tree }
    })
    if (result.status !== 'approved') throw new Error(result.status)
    expect(await git(repo, 'show', `${result.branch}:src/total.mjs`)).toBe(fixed)
  })

  it('stops at the turn limit', async () => {
    const repo = await makeRepo({}, { limits: { turns: 3 } })
    const look = { use: [{ tool: 'list_files', input: {} }] }
    const { result } = await start(repo, [look, look, look, look], neverAsked)
    expect(result).toMatchObject({ status: 'failed', code: 'turn_limit' })
  })

  it('reports the agent’s own explanation when it changes nothing', async () => {
    const repo = await makeRepo()
    const { result } = await start(repo, [{ say: 'The task contradicts AGENTS.md.' }], neverAsked)
    expect(result).toEqual({
      status: 'failed',
      code: 'no_change',
      message: 'The task contradicts AGENTS.md.',
    })
  })

  it('can be cancelled, and still cleans up', async () => {
    const repo = await makeRepo({}, {
      checks: [{ name: 'slow', command: process.execPath, args: ['-e', 'setTimeout(() => {}, 60000)'] }],
    })
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 1500)
    const { result } = await start(
      repo,
      [{ use: [write('src/total.mjs', fixed)] }, {}],
      neverAsked,
      controller.signal,
    )
    expect(result).toMatchObject({ status: 'failed', code: 'cancelled' })
    expect((await git(repo, 'worktree', 'list')).trim().split('\n')).toHaveLength(1)
  })

  it.each([
    ['broken JSON', { 'draftgate.json': '' }, 'not valid JSON'],
    ['no checks', { 'draftgate.json': '{"checks":[]}' }, 'at least one check'],
    ['a typo', { 'draftgate.json': '{"cheks":[]}' }, 'cheks'],
  ])('explains a config with %s', async (_, files, message) => {
    const { result } = await start(await makeRepo(files), [{}], neverAsked)
    expect(result).toMatchObject({ status: 'failed', code: 'config', message: expect.stringContaining(message) })
  })

  it('does not leak model credentials to checks', async () => {
    process.env.ANTHROPIC_API_KEY = 'secret'
    try {
      const print = { name: 'env', command: process.execPath, args: ['-e', 'console.log("key:", process.env.ANTHROPIC_API_KEY)'] }
      const repo = await makeRepo({}, { checks: [print] })
      const { events } = await start(repo, [{ use: [write('src/total.mjs', fixed)] }, {}], approve)
      expect(events.find((e) => e.type === 'check.finished')).toMatchObject({ output: 'key: undefined' })
    } finally {
      delete process.env.ANTHROPIC_API_KEY
    }
  })
})
