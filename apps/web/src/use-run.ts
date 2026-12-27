import { initialState, reduce, type Decision, type RunState } from '@draftgate/core/state'
import { useCallback, useEffect, useReducer, useState } from 'react'
import { delayBefore, respond, untilReview } from './demo'
import { followRun, sendDecision } from './live'

export type RunControls = {
  state: RunState
  demo: boolean
  /** Why the connection to the CLI ended, if it was not the run finishing. */
  disconnected: string | undefined
  decide: (decision: Decision) => Promise<void>
  replay: () => void
  skip: () => void
}

type Action = Parameters<typeof reduce>[1] | { type: 'restart' } | { type: 'skip' }

function reducer(state: RunState, action: Action): RunState {
  if (action.type === 'restart') return initialState
  if (action.type === 'skip') return untilReview.reduce(reduce, initialState)
  return reduce(state, action)
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function useRun(token: string | null): RunControls {
  const [state, dispatch] = useReducer(reducer, initialState)
  const [next, setNext] = useState(0)
  const [disconnected, setDisconnected] = useState<string>()
  const demo = token === null

  useEffect(() => {
    if (token === null) return
    const controller = new AbortController()
    dispatch({ type: 'restart' })
    followRun(token, dispatch, controller.signal).then(
      () => setDisconnected('DraftGate has stopped running.'),
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setDisconnected(error instanceof Error ? error.message : 'Could not reach DraftGate.')
        }
      },
    )
    return () => controller.abort()
  }, [token])

  const skip = useCallback(() => {
    dispatch({ type: 'skip' })
    setNext(untilReview.length)
  }, [])

  const event = demo ? untilReview[next] : undefined
  useEffect(() => {
    if (!event) return
    const timer = setTimeout(
      () => {
        if (reducedMotion()) return skip()
        dispatch(event)
        setNext((n) => n + 1)
      },
      reducedMotion() ? 0 : delayBefore(event),
    )
    return () => clearTimeout(timer)
  }, [event, skip])

  const decide = useCallback(
    async (decision: Decision) => {
      if (token === null) dispatch(respond(decision))
      else await sendDecision(token, decision)
    },
    [token],
  )
  const replay = useCallback(() => {
    dispatch({ type: 'restart' })
    setNext(0)
  }, [])

  return { state, demo, disconnected, decide, replay, skip }
}
