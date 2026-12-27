import type { Attempt, CheckState, Step } from '@draftgate/core/state'

const verbs: Record<string, string> = {
  list_files: 'Listed',
  read_file: 'Read',
  search: 'Searched for',
  edit_file: 'Edited',
  write_file: 'Wrote',
}

function StepRow({ step }: { step: Step }) {
  if (step.kind === 'said') return <li className="said">{step.text}</li>
  const target = <code>{step.summary}</code>
  if (step.ok) {
    return (
      <li className="tool">
        {verbs[step.tool] ?? step.tool} {target}
      </li>
    )
  }
  return (
    <li className="tool denied">
      <strong>Blocked:</strong> {blockedVerbs[step.tool] ?? step.tool} {target}
      <span className="why">{step.error}</span>
    </li>
  )
}

const blockedVerbs: Record<string, string> = { edit_file: 'edit', write_file: 'write to', read_file: 'read' }

const checkText = { running: 'Running', passed: 'Passed', failed: 'Failed' }

function CheckRow({ check }: { check: CheckState }) {
  const title = (
    <>
      <span className={`mark ${check.status}`} aria-hidden="true" />
      <span className="check-name">{check.name}</span>
      <span className="check-status">
        {checkText[check.status]}
        {check.status !== 'running' && ` in ${(check.durationMs / 1000).toFixed(1)}s`}
      </span>
    </>
  )
  if (!check.output) return <li className="check">{title}</li>
  return (
    <li>
      <details open={check.status === 'failed'}>
        <summary className="check">{title}</summary>
        <pre tabIndex={0}>{check.output}</pre>
      </details>
    </li>
  )
}

export function Timeline({ attempts }: { attempts: Attempt[] }) {
  return (
    <ol className="timeline">
      {attempts.map((attempt, index) => (
        <li key={index} className="attempt">
          <h3>Draft {index + 1}</h3>
          {attempt.note && (
            <p className="note">
              You asked: <q>{attempt.note}</q>
            </p>
          )}
          <ul className="steps">
            {attempt.steps.map((step, i) => (
              <StepRow key={i} step={step} />
            ))}
          </ul>
          {attempt.checks.length > 0 && (
            <ul className="checks" aria-label={`Checks on draft ${index + 1}`}>
              {attempt.checks.map((check) => (
                <CheckRow key={check.name} check={check} />
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  )
}
