import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)

/** The same bytes and no hooks or helpers, whatever the user's git is set up to do. */
const settings = ['core.autocrlf=false', 'core.quotepath=false', 'core.hooksPath=/dev/null', 'core.fsmonitor=false']
  .flatMap((setting) => ['-c', setting])

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  // Set when we are started from inside a git hook, and would point at the wrong repo.
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete env[name]

  const { stdout } = await exec('git', [...settings, ...args], {
    cwd,
    env,
    maxBuffer: 128 * 1024 * 1024,
    windowsHide: true,
  })
  return stdout
}

/** For commands where exit code 1 means "no", not "broken". */
export async function gitAnswers(cwd: string, ...args: string[]): Promise<string | null> {
  try {
    return await git(cwd, ...args)
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return null
    throw error
  }
}
