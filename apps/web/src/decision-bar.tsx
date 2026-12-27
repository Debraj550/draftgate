import type { Decision } from '@draftgate/core/state'
import { useState, type FormEvent } from 'react'

export function DecisionBar({
  tree,
  decide,
}: {
  tree: string
  decide: (decision: Decision) => Promise<void>
}) {
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function send(decision: Decision) {
    setBusy(true)
    setError(undefined)
    try {
      await decide(decision)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }
  function askForChanges(event: FormEvent) {
    event.preventDefault()
    if (note.trim()) void send({ type: 'changes', note: note.trim() })
  }

  return (
    <section className="decision" aria-label="Your decision">
      {error && <p role="alert">{error}</p>}
      {asking ? (
        <form onSubmit={askForChanges}>
          <label htmlFor="note">What should change?</label>
          <textarea id="note" rows={3} autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="buttons">
            <button type="submit" className="primary" disabled={busy || !note.trim()}>
              Send to the agent
            </button>
            <button type="button" onClick={() => setAsking(false)}>
              Back
            </button>
          </div>
        </form>
      ) : (
        <div className="buttons">
          <button className="primary" disabled={busy} onClick={() => void send({ type: 'approve', tree })}>
            Approve and create branch
          </button>
          <button disabled={busy} onClick={() => setAsking(true)}>
            Ask for changes
          </button>
          <button disabled={busy} onClick={() => void send({ type: 'reject' })}>
            Reject
          </button>
        </div>
      )}
    </section>
  )
}
