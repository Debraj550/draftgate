import { randomBytes } from 'node:crypto'
import { runCommand, type CommandResult } from './checks.js'
import { configFile, parseConfig, protectedGlobs, type Config } from './config.js'
import { noUsage, type Decision, type LoggedEvent, type RunEvent, type Usage } from './events.js'
import { RunFailure } from './failure.js'
import type { Model, ModelInput, ModelSession, ModelTurn } from './model.js'
import { changesMessage, failureMessage, systemPrompt } from './prompt.js'
import { findReviewFlags } from './review-flags.js'
import { toolSpecs, useTool } from './tools.js'
import { Workspace } from './workspace.js'

export type Review = Extract<RunEvent, { type: 'review.ready' }>

export type RunOptions = {
  repo: string
  task: string
  model: Model
  /** The gate. Nothing leaves the workspace until this resolves with an approval. */
  review: (review: Review) => Promise<Decision>
  onEvent?: (event: LoggedEvent) => void
  signal?: AbortSignal
}

export type RunResult =
  | { status: 'approved'; branch: string; commit: string }
  | { status: 'rejected' }
  | { status: 'failed'; code: RunFailure['code']; message: string }

/** Draft, check, fix, review. See docs/architecture.md for the reasoning. */
export async function run(options: RunOptions): Promise<RunResult> {
  let seq = 0
  const emit = (event: RunEvent) => options.onEvent?.({ ...event, seq: seq++, at: Date.now() })
  let workspace: Workspace | undefined

  try {
    workspace = await Workspace.open(options.repo)
    return await new Run(options, workspace, emit).go()
  } catch (error) {
    const failure = options.signal?.aborted
      ? new RunFailure('cancelled', 'Cancelled')
      : error instanceof RunFailure
        ? error
        : new RunFailure('internal', error instanceof Error ? error.message : String(error))
    emit({ type: 'run.failed', code: failure.code, message: failure.message })
    return { status: 'failed', code: failure.code, message: failure.message }
  } finally {
    await workspace?.close()
  }
}

class Run {
  readonly #id = randomBytes(4).toString('hex')
  #turns = 0
  #usage: Usage = noUsage

  constructor(
    private readonly options: RunOptions,
    private readonly workspace: Workspace,
    private readonly emit: (event: RunEvent) => void,
  ) {}

  async go(): Promise<RunResult> {
    const { workspace, options, emit } = this
    const { config, rules } = await this.#loadConfig()
    workspace.protect(protectedGlobs(config))

    emit({
      type: 'run.started',
      id: this.#id,
      task: options.task,
      model: options.model.name,
      base: workspace.baseCommit,
      rules: rules.map(({ file }) => file),
      checks: config.checks.map(({ name }) => name),
      limits: config.limits,
    })

    for (const command of config.setup) {
      const { ok, output } = await runCommand(command, workspace.root, options.signal)
      if (!ok) throw new RunFailure('setup_failed', `Setup step "${command.name}" failed:\n${output}`)
    }
    // Setup may touch tracked files, like a lockfile. That is not part of the change.
    await workspace.restore(workspace.baseTree)

    const session = options.model.start({
      system: systemPrompt(rules, config.checks.map(({ name }) => name)),
      tools: toolSpecs,
    })

    let message = options.task
    for (;;) {
      const review = await this.#draftUntilGreen(session, message, config)
      emit(review)
      const decision = await options.review(review)
      options.signal?.throwIfAborted()

      switch (decision.type) {
        case 'changes':
          emit({ type: 'review.changes', note: decision.note })
          message = changesMessage(decision.note)
          break
        case 'reject':
          emit({ type: 'run.rejected', ...(decision.reason ? { reason: decision.reason } : {}) })
          return { status: 'rejected' }
        case 'approve': {
          // An approval names the exact files it is for, so it cannot be applied to others.
          if (decision.tree !== review.tree) {
            throw new RunFailure('stale_review', 'The approval was for a different version of the change.')
          }
          const branch = `draftgate/${this.#id}`
          const commit = await workspace.createBranch(branch, review.tree, this.#commitMessage())
          emit({ type: 'run.approved', branch, commit })
          return { status: 'approved', branch, commit }
        }
      }
    }
  }

  /** Loops between the model and the checks. Only ever returns a change that passed. */
  async #draftUntilGreen(session: ModelSession, message: string, config: Config): Promise<Review> {
    const { workspace, emit } = this

    for (let attempt = 1; ; attempt++) {
      const summary = await this.#work(session, { type: 'message', text: message }, config)

      // From here on the change is this tree. Checks run against it, the reviewer sees
      // it and approval commits it, so all three are certain to be the same files.
      const tree = await workspace.snapshot()
      if (tree === workspace.baseTree) {
        throw new RunFailure('no_change', summary || 'The agent finished without changing anything.')
      }
      const files = await workspace.diff(tree)
      emit({ type: 'draft.ready', attempt, tree, filesChanged: files.length })

      const failed = await this.#check(config, attempt)
      await workspace.restore(tree)
      if (failed.length === 0) {
        return { type: 'review.ready', attempt, tree, files, flags: findReviewFlags(files) }
      }

      const names = failed.map(({ name }) => name)
      emit({ type: 'attempt.failed', attempt, failed: names })
      const left = config.limits.attempts - attempt
      if (left === 0) {
        throw new RunFailure(
          'checks_failed',
          `Still failing after ${attempt} ${attempt === 1 ? 'attempt' : 'attempts'}: ${names.join(', ')}`,
        )
      }
      message = failureMessage(failed, left)
    }
  }

  /** Lets the model call tools until it stops asking for them. */
  async #work(session: ModelSession, first: ModelInput, config: Config): Promise<string> {
    let turn = await this.#send(session, first, config)
    while (turn.toolCalls.length > 0) {
      const results = []
      // One at a time, in order: a later call may depend on an earlier edit.
      for (const call of turn.toolCalls) {
        const { summary, ...result } = await useTool(call, this.workspace)
        results.push(result)
        this.emit({
          type: 'tool.used',
          tool: call.name,
          summary,
          ok: result.ok,
          ...(result.ok ? {} : { error: result.content }),
        })
      }
      turn = await this.#send(session, { type: 'tool_results', results }, config)
    }
    return turn.text
  }

  async #send(session: ModelSession, input: ModelInput, { limits }: Config): Promise<ModelTurn> {
    this.options.signal?.throwIfAborted()
    if (this.#turns >= limits.turns) {
      throw new RunFailure('turn_limit', `Stopped after ${limits.turns} model turns.`)
    }
    const turn = await session.send(input, this.options.signal)
    this.#turns++
    this.#usage = {
      inputTokens: this.#usage.inputTokens + turn.usage.inputTokens,
      outputTokens: this.#usage.outputTokens + turn.usage.outputTokens,
      cacheReadTokens: this.#usage.cacheReadTokens + turn.usage.cacheReadTokens,
      cacheWriteTokens: this.#usage.cacheWriteTokens + turn.usage.cacheWriteTokens,
    }
    if (turn.text) this.emit({ type: 'model.said', text: turn.text })
    this.emit({ type: 'usage', turns: this.#turns, total: this.#usage })

    const spent = Object.values(this.#usage).reduce((sum, tokens) => sum + tokens, 0)
    if (spent > limits.tokens) {
      throw new RunFailure('token_limit', `Stopped after ${spent.toLocaleString('en')} tokens.`)
    }
    return turn
  }

  async #check(config: Config, attempt: number) {
    const failed: ({ name: string } & CommandResult)[] = []
    for (const command of config.checks) {
      const { name } = command
      this.emit({ type: 'check.started', attempt, name })
      const result = await runCommand(command, this.workspace.root, this.options.signal)
      this.options.signal?.throwIfAborted()
      this.emit({ type: 'check.finished', attempt, name, ...result })
      if (!result.ok) failed.push({ name, ...result })
    }
    return failed
  }

  /** Read from the commit, not the checkout, so a run always uses reviewed settings. */
  async #loadConfig() {
    const source = await this.workspace.readCommitted(configFile)
    if (source === null) {
      throw new RunFailure('config', `Add a ${configFile} to the repository and commit it first.`)
    }
    const config = parseConfig(source)
    const rules = []
    for (const file of config.rules) {
      const text = await this.workspace.readCommitted(file)
      if (text === null) throw new RunFailure('config', `The rules file ${file} is not in the last commit.`)
      rules.push({ file, text })
    }
    return { config, rules }
  }

  #commitMessage() {
    const [subject = '', ...rest] = this.options.task.trim().split('\n')
    const title = subject.length > 72 ? `${subject.slice(0, 69)}...` : subject
    const body = subject.length > 72 || rest.length > 0 ? `\n\n${this.options.task.trim()}` : ''
    return `${title}${body}\n\nDrafted-by: ${this.options.model.name} (DraftGate ${this.#id})\n`
  }
}
