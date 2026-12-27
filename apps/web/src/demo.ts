import type { Decision, LoggedEvent, RunEvent } from '@draftgate/core/state'
import recorded from './demo-run.json'

const events = recorded as LoggedEvent[]
const end = events.findIndex(({ type }) => type === 'review.ready') + 1

/** Up to the point where a person has to decide. The rest depends on the visitor. */
export const untilReview = events.slice(0, end)

/** Slow enough to follow. The real gaps are a few milliseconds, or minutes. */
export function delayBefore(event: LoggedEvent): number {
  switch (event.type) {
    case 'model.said':
      return 700
    case 'tool.used':
      return event.ok ? 350 : 900
    case 'check.finished':
      return 900
    case 'attempt.failed':
      return 600
    default:
      return 60
  }
}

/** What the engine would answer. Changes need a real model, so the demo says so. */
export function respond(decision: Decision): RunEvent {
  if (decision.type === 'approve') {
    const approved = events.find((event) => event.type === 'run.approved')
    if (approved) return approved
  }
  if (decision.type === 'reject') return { type: 'run.rejected' }
  throw new Error('This recorded run cannot be changed. Run DraftGate on your own repository to try that.')
}
