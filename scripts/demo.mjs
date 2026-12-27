// Copies the example into its own repository and runs DraftGate on it with scripted model
// turns. With --record, approves the result and saves the events for the web demo.
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { run, scripted } from '../packages/core/dist/index.js'

const root = path.resolve(import.meta.dirname, '..')
const script = path.join(root, 'examples/cart/run.script.json')
const task = 'Add percentage discounts to the cart total'

const repo = mkdtempSync(path.join(tmpdir(), 'draftgate-demo-'))
try {
  cpSync(path.join(root, 'examples/cart'), repo, { recursive: true })
  rmSync(path.join(repo, 'run.script.json'))
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' })
  git('init', '-b', 'main')
  git('config', 'user.name', 'DraftGate demo')
  git('config', 'user.email', 'demo@example.com')
  git('add', '-A')
  git('commit', '-m', 'Start')

  if (process.argv.includes('--record')) {
    const events = []
    const result = await run({
      repo,
      task,
      model: scripted(JSON.parse(readFileSync(script, 'utf8'))),
      review: async ({ tree }) => ({ type: 'approve', tree }),
      onEvent: (event) => events.push(event),
    })
    if (result.status !== 'approved') throw new Error(`The demo run ended as ${result.status}`)
    const file = path.join(root, 'apps/web/src/demo-run.json')
    writeFileSync(file, `${JSON.stringify(events, null, 2)}\n`)
    console.log(`Recorded ${events.length} events`)
  } else {
    const cli = path.join(root, 'packages/cli/dist/main.js')
    const args = [cli, 'run', task, '--repo', repo, '--script', script, ...process.argv.slice(2)]
    process.exitCode = spawnSync(process.execPath, args, { stdio: 'inherit' }).status ?? 1
  }
} finally {
  rmSync(repo, { recursive: true, force: true, maxRetries: 5 })
}
