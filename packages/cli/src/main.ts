#!/usr/bin/env node
import { access, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { claude, configFile, run, Script, scripted, type LoggedEvent } from '@draftgate/core'
import { serveReview } from './server.js'
import { askInTerminal, printEvent } from './terminal.js'

const help = `DraftGate: an agent drafts a change, your checks test it, you decide.

  draftgate init                 Add a starter ${configFile}
  draftgate run "<task>"         Draft a change, then review it in the terminal

Options
  --ui                Review in the browser instead
  --port <number>     Port for --ui (default: any free port)
  --repo <folder>     Repository to work on (default: this folder)
  --model <id>        Claude model to use (default: claude-opus-5-6)
  --effort <level>    low, medium, high, xhigh or max (default: medium)
  --script <file>     Play fixed model turns from a JSON file instead of calling Claude
  --log <file>        Save every event as JSON
`

const starter = `{
  "rules": ["AGENTS.md"],
  "setup": [{ "name": "install", "command": "pnpm", "args": ["install", "--frozen-lockfile"] }],
  "checks": [
    { "name": "types", "command": "pnpm", "args": ["typecheck"] },
    { "name": "lint", "command": "pnpm", "args": ["lint"] },
    { "name": "tests", "command": "pnpm", "args": ["test"] }
  ],
  "limits": { "attempts": 3 }
}
`

const efforts = ['low', 'medium', 'high', 'xhigh', 'max'] as const

class UsageError extends Error {}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      ui: { type: 'boolean' },
      port: { type: 'string' },
      repo: { type: 'string' },
      model: { type: 'string' },
      effort: { type: 'string' },
      script: { type: 'string' },
      log: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const [command, ...rest] = positionals
  const repo = path.resolve(values.repo ?? '.')

  if (values.help || !command) {
    process.stdout.write(help)
    return 0
  }
  if (command === 'init') return init(repo)
  if (command !== 'run') throw new UsageError(`Unknown command "${command}"`)

  const task = rest.join(' ').trim()
  if (!task) throw new UsageError('Say what to change: draftgate run "<task>"')
  const effort = efforts.find((level) => level === (values.effort ?? 'medium'))
  if (!effort) throw new UsageError(`--effort must be one of ${efforts.join(', ')}`)
  const port = Number(values.port ?? 0)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError('--port must be a port number')

  const model = values.script
    ? scripted(Script.parse(JSON.parse(await readFile(values.script, 'utf8'))))
    : claude({ effort, ...(values.model ? { model: values.model } : {}) })

  const controller = new AbortController()
  // The first Ctrl+C cleans up. A second one, if that hangs, quits as usual.
  process.once('SIGINT', () => controller.abort())

  const webRoot = path.resolve(import.meta.dirname, '../../../apps/web/dist')
  const server = values.ui ? await serveReview(webRoot, port) : undefined
  if (server) process.stdout.write(`Review at ${server.url}\n\n`)

  const log: LoggedEvent[] = []
  const result = await run({
    repo,
    task,
    model,
    signal: controller.signal,
    review: (review) => {
      if (!server) return askInTerminal(review, controller.signal)
      process.stdout.write(`\nReady for you to review at ${server.url}\n`)
      return server.nextDecision(controller.signal)
    },
    onEvent: (event) => {
      log.push(event)
      printEvent(event)
      server?.publish(event)
    },
  })

  if (values.log) await writeFile(values.log, `${JSON.stringify(log, null, 2)}\n`)
  // Give the browser a moment to receive the last event.
  if (server) await new Promise((resolve) => setTimeout(resolve, 300))
  await server?.close()
  return result.status === 'failed' ? 1 : 0
}

async function init(repo: string) {
  const file = path.join(repo, configFile)
  const exists = await access(file).then(() => true, () => false)
  if (exists) throw new UsageError(`${configFile} already exists`)
  await writeFile(file, starter)
  process.stdout.write(
    `Created ${configFile}. Match the commands to your project, write your conventions in AGENTS.md, then commit both.\n`,
  )
  return 0
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 2
}
