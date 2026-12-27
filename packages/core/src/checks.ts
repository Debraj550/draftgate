import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { spawn } from 'cross-spawn'
import type { Command } from './config.js'

export type CommandResult = { ok: boolean; output: string; durationMs: number }

const keepStart = 2_000
const keepEnd = 10_000

/** Keeps both ends: the command's first complaint, and the summary it finishes with. */
export function trimOutput(text: string) {
  if (text.length <= keepStart + keepEnd) return text
  const cut = text.length - keepStart - keepEnd
  return `${text.slice(0, keepStart)}\n\n[${cut} characters removed]\n\n${text.slice(-keepEnd)}`
}

/**
 * Runs one configured command. No shell is involved, and the model never supplies any
 * part of it. The code under test was written by a model though, so credentials for the
 * model itself are removed from its environment.
 */
export function runCommand(
  { command, args, timeoutSeconds }: Command,
  cwd: string,
  signal?: AbortSignal,
): Promise<CommandResult> {
  const started = performance.now()
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(ANTHROPIC|DRAFTGATE)_/i.test(name)),
  )

  return new Promise((resolve) => {
    const posix = process.platform !== 'win32'
    const child = spawn(command, args, {
      cwd,
      env: { ...env, CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      // Its own process group, so a timeout can stop everything it started.
      detached: posix,
      windowsHide: true,
    })

    let output = ''
    let stopped: string | undefined
    const collect = (chunk: Buffer) => {
      output += chunk.toString('utf8')
      if (output.length > 4 * (keepStart + keepEnd)) output = trimOutput(output)
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)

    const stop = (why: string) => {
      stopped ??= why
      killTree(child, posix)
    }
    const timer = setTimeout(() => stop(`Stopped after ${timeoutSeconds} seconds`), timeoutSeconds * 1000)
    const onAbort = () => stop('Cancelled')
    if (signal?.aborted) onAbort()
    signal?.addEventListener('abort', onAbort, { once: true })

    let settled = false
    const finish = (ok: boolean, note?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve({
        ok,
        output: trimOutput([output.trim(), note].filter(Boolean).join('\n')),
        durationMs: Math.round(performance.now() - started),
      })
    }
    child.on('error', (error) => finish(false, `Could not start "${command}": ${error.message}`))
    child.on('close', (code) => {
      if (stopped) finish(false, stopped)
      else finish(code === 0, code === 0 ? undefined : `Exit code ${code ?? 'unknown'}`)
    })
  })
}

function killTree(child: ChildProcess, posix: boolean) {
  if (child.pid === undefined) return
  try {
    if (posix) process.kill(-child.pid, 'SIGKILL')
    else nodeSpawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
  } catch {
    child.kill('SIGKILL')
  }
}
