import type { RunState } from '@draftgate/core/state'
import { DecisionBar } from './decision-bar'
import { Diff } from './diff'
import { Timeline } from './timeline'
import { useRun } from './use-run'

const phases: Record<RunState['phase'], string> = {
  starting: 'Starting',
  drafting: 'The agent is drafting',
  checking: 'Running your checks',
  reviewing: 'Waiting for you',
  approved: 'Approved',
  rejected: 'Rejected',
  failed: 'Stopped',
}

/** Takes the place of the buttons, so the answer appears where the question was. */
function Outcome({ state: { phase, result, failure } }: { state: RunState }) {
  if (result) {
    return (
      <p className="outcome approved">
        Your approval created the branch <code>{result.branch}</code>. Merge it with{' '}
        <code>git merge {result.branch}</code>
      </p>
    )
  }
  if (failure) return <p className="outcome failed">{failure.message}</p>
  if (phase === 'rejected') return <p className="outcome">Rejected. Nothing was kept.</p>
  return null
}

export function App({ token }: { token: string | null }) {
  const { state, demo, disconnected, decide, replay, skip } = useRun(token)
  const { phase, started, review, usage } = state
  const finished = phase === 'approved' || phase === 'rejected' || phase === 'failed'
  const tokens = usage ? Object.values(usage.total).reduce((sum, n) => sum + n, 0) : 0

  return (
    <>
      <header>
        <div className="top">
          <p className="brand">
            <img src="./icon.svg" alt="" width="28" height="28" /> DraftGate
          </p>
          <a href="https://github.com/Debraj550/draftgate">Source on GitHub</a>
        </div>
        {demo && (
          <div className="demo">
            <p>
              A recorded run on a small example project. The engine, checks and diff are real. The agent’s
              turns are scripted, so this needs no API key.
            </p>
            {review || finished ? (
              <button onClick={replay}>Play again</button>
            ) : (
              <button onClick={skip}>Skip to the review</button>
            )}
          </div>
        )}
        <h1>{started?.task ?? 'Connecting to your run'}</h1>
        <p className="status">
          <span className={`phase ${phase}`} role="status">
            {phases[phase]}
          </span>
          {started && (
            <span>
              {started.model}, from commit <code>{started.base.slice(0, 8)}</code>
              {tokens > 0 && `, ${tokens.toLocaleString('en')} tokens`}
            </span>
          )}
        </p>
      </header>

      <main>
        <section className="run" aria-labelledby="run-title">
          <h2 id="run-title">What the agent did</h2>
          <Timeline attempts={state.attempts} />
        </section>

        <section className="review" aria-labelledby="review-title">
          <h2 id="review-title">The change</h2>
          {disconnected && !finished && (
            <p className="outcome failed" role="alert">
              {disconnected}
            </p>
          )}
          {review ? (
            <>
              {review.flags.length > 0 ? (
                <div className="flags">
                  <h3>Look closely at</h3>
                  <ul>
                    {review.flags.map((flag, i) => (
                      <li key={i}>
                        <code>
                          {flag.path}
                          {flag.line && `:${flag.line}`}
                        </code>{' '}
                        {flag.message}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="clear">
                  All checks pass. No skipped tests, lost assertions, silenced checks, hidden characters or
                  dependency changes found.
                </p>
              )}
              <Diff files={review.files} flags={review.flags} />
              {phase === 'reviewing' && <DecisionBar key={review.tree} tree={review.tree} decide={decide} />}
              <Outcome state={state} />
            </>
          ) : finished ? (
            <Outcome state={state} />
          ) : (
            <p className="waiting">You will see the diff here once every check passes. Not before.</p>
          )}
        </section>
      </main>
    </>
  )
}
