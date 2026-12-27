import type { FileDiff } from './diff.js'
import type { FailureCode } from './failure.js'
import type { ReviewFlag } from './review-flags.js'

export type Usage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export const noUsage: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
}

export type Decision =
  | { type: 'approve'; tree: string }
  | { type: 'changes'; note: string }
  | { type: 'reject'; reason?: string | undefined }

/**
 * Everything that happens in a run, in order. The terminal, the web UI, the tests
 * and the recorded demo are all built from this one stream.
 */
export type RunEvent =
  | {
      type: 'run.started'
      id: string
      task: string
      model: string
      base: string
      rules: string[]
      checks: string[]
      limits: { attempts: number; turns: number; tokens: number }
    }
  | { type: 'model.said'; text: string }
  | { type: 'tool.used'; tool: string; summary: string; ok: boolean; error?: string }
  | { type: 'usage'; turns: number; total: Usage }
  | { type: 'draft.ready'; attempt: number; tree: string; filesChanged: number }
  | { type: 'check.started'; attempt: number; name: string }
  | {
      type: 'check.finished'
      attempt: number
      name: string
      ok: boolean
      output: string
      durationMs: number
    }
  | { type: 'attempt.failed'; attempt: number; failed: string[] }
  | { type: 'review.ready'; attempt: number; tree: string; files: FileDiff[]; flags: ReviewFlag[] }
  | { type: 'review.changes'; note: string }
  | { type: 'run.approved'; branch: string; commit: string }
  | { type: 'run.rejected'; reason?: string }
  | { type: 'run.failed'; code: FailureCode; message: string }

export type LoggedEvent = RunEvent & { seq: number; at: number }
