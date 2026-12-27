// Safe for the browser: only types are imported here.
import type { FileDiff } from './diff.js'
import type { LoggedEvent, RunEvent, Usage } from './events.js'
import type { FailureCode } from './failure.js'
import type { ReviewFlag } from './review-flags.js'

export type { DiffLine, FileDiff, Hunk } from './diff.js'
export type { Decision, LoggedEvent, RunEvent, Usage } from './events.js'
export type { ReviewFlag } from './review-flags.js'

export type CheckState = {
  name: string
  status: 'running' | 'passed' | 'failed'
  output: string
  durationMs: number
}

export type Step =
  | { kind: 'said'; text: string }
  | { kind: 'tool'; tool: string; summary: string; ok: boolean; error?: string }

/** One pass of drafting followed by one pass of checks. */
export type Attempt = {
  steps: Step[]
  checks: CheckState[]
  /** Set when this attempt started because a reviewer asked for changes. */
  note?: string
}

export type RunState = {
  phase: 'starting' | 'drafting' | 'checking' | 'reviewing' | 'approved' | 'rejected' | 'failed'
  started?: Extract<RunEvent, { type: 'run.started' }>
  attempts: Attempt[]
  review?: { tree: string; files: FileDiff[]; flags: ReviewFlag[] }
  usage?: { turns: number; total: Usage }
  result?: { branch: string; commit: string }
  failure?: { code: FailureCode; message: string }
}

export const initialState: RunState = { phase: 'starting', attempts: [] }

/** Folds one event into what a screen needs to show. */
export function reduce(state: RunState, event: LoggedEvent | RunEvent): RunState {
  const latest = (change: (attempt: Attempt) => Attempt): Attempt[] =>
    state.attempts.map((a, i) => (i === state.attempts.length - 1 ? change(a) : a))
  const empty: Attempt = { steps: [], checks: [] }

  switch (event.type) {
    case 'run.started':
      return { ...state, phase: 'drafting', started: event, attempts: [empty] }
    case 'model.said':
      return {
        ...state,
        attempts: latest((a) => ({ ...a, steps: [...a.steps, { kind: 'said', text: event.text }] })),
      }
    case 'tool.used': {
      const { tool, summary, ok, error } = event
      const step: Step = { kind: 'tool', tool, summary, ok, ...(error ? { error } : {}) }
      return { ...state, attempts: latest((a) => ({ ...a, steps: [...a.steps, step] })) }
    }
    case 'usage':
      return { ...state, usage: { turns: event.turns, total: event.total } }
    case 'draft.ready':
      return { ...state, phase: 'checking' }
    case 'check.started':
      return {
        ...state,
        attempts: latest((a) => ({
          ...a,
          checks: [...a.checks, { name: event.name, status: 'running', output: '', durationMs: 0 }],
        })),
      }
    case 'check.finished':
      return {
        ...state,
        attempts: latest((a) => ({
          ...a,
          checks: a.checks.map((check) =>
            check.name === event.name
              ? {
                  name: event.name,
                  status: event.ok ? 'passed' : 'failed',
                  output: event.output,
                  durationMs: event.durationMs,
                }
              : check,
          ),
        })),
      }
    case 'attempt.failed':
      return { ...state, phase: 'drafting', attempts: [...state.attempts, empty] }
    case 'review.ready':
      return {
        ...state,
        phase: 'reviewing',
        review: { tree: event.tree, files: event.files, flags: event.flags },
      }
    case 'review.changes': {
      const { review: _, ...rest } = state
      return { ...rest, phase: 'drafting', attempts: [...state.attempts, { ...empty, note: event.note }] }
    }
    case 'run.approved':
      return { ...state, phase: 'approved', result: { branch: event.branch, commit: event.commit } }
    case 'run.rejected':
      return { ...state, phase: 'rejected' }
    case 'run.failed':
      return {
        ...state,
        // The last failed attempt had already opened a new one that never started.
        attempts: state.attempts.filter(
          (a, i) => i < state.attempts.length - 1 || a.steps.length + a.checks.length > 0,
        ),
        phase: 'failed',
        failure: { code: event.code, message: event.message },
      }
  }
}
