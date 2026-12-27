import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseDiff, type FileDiff } from './diff.js'
import { RunFailure } from './failure.js'
import { git, gitAnswers } from './git.js'

/** Something the agent tried that is not allowed. The message goes back to the agent. */
export class PathDenied extends Error {}

/**
 * A private checkout of the user's repo in a temporary folder. The user's own files,
 * index and branches are never touched; the only thing that can come out is one new
 * branch, made by `createBranch`.
 */
export class Workspace {
  #writeProtected: string[] = []

  private constructor(
    readonly repo: string,
    readonly root: string,
    readonly baseCommit: string,
    readonly baseTree: string,
  ) {}

  static async open(repo: string): Promise<Workspace> {
    const top = await git(repo, 'rev-parse', '--show-toplevel').catch((cause: unknown) => {
      throw new RunFailure('config', `${repo} is not a git repository`, { cause })
    })
    const repoRoot = path.resolve(top.trim())
    const commit = await git(repoRoot, 'rev-parse', '--verify', 'HEAD^{commit}').catch(
      (cause: unknown) => {
        throw new RunFailure('config', 'The repository has no commits yet', { cause })
      },
    )
    const tree = await git(repoRoot, 'rev-parse', 'HEAD^{tree}')
    // Approval makes a commit. Find out now if git would refuse, not after a long run.
    await git(repoRoot, 'var', 'GIT_COMMITTER_IDENT').catch((cause: unknown) => {
      throw new RunFailure('config', 'Tell git who you are first: set user.name and user.email', { cause })
    })

    // realpath, because containment checks below compare resolved paths.
    const parent = await realpath(await mkdtemp(path.join(tmpdir(), 'draftgate-')))
    const root = path.join(parent, 'repo')
    try {
      await git(repoRoot, 'worktree', 'add', '--detach', '--quiet', root, commit.trim())
    } catch (error) {
      await rm(parent, { recursive: true, force: true })
      throw error
    }
    return new Workspace(repoRoot, root, commit.trim(), tree.trim())
  }

  protect(globs: string[]) {
    this.#writeProtected = globs.map((glob) => glob.toLowerCase())
  }

  /** Reads a file as it was committed, whatever has happened to the checkout since. */
  async readCommitted(file: string): Promise<string | null> {
    return git(this.root, 'show', `${this.baseCommit}:${file}`).catch(() => null)
  }

  async read(file: string): Promise<string> {
    return readFile((await this.#resolve(file)).absolute, 'utf8')
  }

  async write(file: string, content: string): Promise<void> {
    const { absolute, relative } = await this.#resolve(file)
    // Case-insensitive, because "DraftGate.json" is the same file on Windows and macOS.
    const lower = relative.toLowerCase()
    if (this.#writeProtected.some((glob) => path.posix.matchesGlob(lower, glob))) {
      throw new PathDenied(`${relative} is protected and cannot be changed by the agent`)
    }
    // An ignored file could make checks pass and then be missing from the reviewed diff.
    if ((await gitAnswers(this.root, 'check-ignore', '--no-index', '--', relative)) !== null) {
      throw new PathDenied(`${relative} is ignored by git, so a reviewer would never see it`)
    }
    await mkdir(path.dirname(absolute), { recursive: true })
    await writeFile(absolute, content)
  }

  async list(): Promise<string[]> {
    const out = await git(this.root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')
    return [...new Set(out.split('\0').filter(Boolean))].sort()
  }

  async search(text: string): Promise<string> {
    const args = ['grep', '-n', '-I', '-i', '--fixed-strings', '--untracked', '--max-count=20', '-e', text]
    return (await gitAnswers(this.root, ...args)) ?? ''
  }

  /** Stores the current files as an immutable git tree and returns its hash. */
  async snapshot(): Promise<string> {
    await git(this.root, 'add', '--all')
    return (await git(this.root, 'write-tree')).trim()
  }

  /** Undoes anything done since a snapshot. Ignored files, like node_modules, stay. */
  async restore(tree: string): Promise<void> {
    await git(this.root, 'read-tree', '--reset', '-u', tree)
    await git(this.root, 'clean', '-ffdq')
  }

  async diff(tree: string): Promise<FileDiff[]> {
    return parseDiff(
      await git(
        this.root,
        'diff-tree',
        '-p',
        '--no-color',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        '--src-prefix=a/',
        '--dst-prefix=b/',
        '--unified=4',
        this.baseTree,
        tree,
      ),
    )
  }

  /** Commits exactly this tree on top of the starting commit, on a new branch. */
  async createBranch(branch: string, tree: string, message: string): Promise<string> {
    const commit = (
      await git(this.repo, 'commit-tree', tree, '-p', this.baseCommit, '-m', message)
    ).trim()
    // The empty old value makes git refuse if the branch already exists.
    await git(this.repo, 'update-ref', `refs/heads/${branch}`, commit, '')
    return commit
  }

  async close(): Promise<void> {
    await git(this.repo, 'worktree', 'remove', '--force', this.root).catch(() => {})
    await rm(path.dirname(this.root), { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
    await git(this.repo, 'worktree', 'prune').catch(() => {})
  }

  /** Turns a path from the model into one that is certainly inside the checkout. */
  async #resolve(file: string): Promise<{ absolute: string; relative: string }> {
    const relative = path.posix.normalize(file.replaceAll('\\', '/'))
    const denied = (why: string) => new PathDenied(`"${file}" ${why}`)

    if (file.includes('\0') || path.posix.isAbsolute(relative) || path.win32.isAbsolute(relative)) {
      throw denied('must be a path relative to the repository')
    }
    const segments = relative.split('/')
    if (relative === '.' || segments[0] === '..') throw denied('is outside the repository')
    for (const segment of segments) {
      // Windows drops trailing dots and spaces and treats ":" as a stream, so ".git." is ".git".
      if (/[. ]$|:/.test(segment)) throw denied('is not a portable path')
      if (segment.toLowerCase() === '.git') throw denied('is git’s own data')
    }

    const absolute = path.join(this.root, ...segments)
    // The path can still leave through a symlink, so check where its deepest real folder is.
    let existing = absolute
    for (;;) {
      const real = await realpath(existing).catch(() => null)
      if (real !== null) {
        const within = path.relative(this.root, real)
        if (within === '..' || within.startsWith(`..${path.sep}`) || path.isAbsolute(within)) {
          throw denied('leads outside the repository')
        }
        return { absolute, relative }
      }
      existing = path.dirname(existing)
    }
  }
}
