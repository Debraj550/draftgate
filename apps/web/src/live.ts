import type { Decision, LoggedEvent } from '@draftgate/core/state'

const storageKey = 'draftgate-token'

/** The CLI puts a one-time token after "#". Keep it for reloads and hide it from the address bar. */
export function takeToken(): string | null {
  const token = new URLSearchParams(location.hash.slice(1)).get('token')
  if (!token) return sessionStorage.getItem(storageKey)
  sessionStorage.setItem(storageKey, token)
  history.replaceState(null, '', location.pathname)
  return token
}

export async function followRun(
  token: string,
  onEvent: (event: LoggedEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  // EventSource cannot send the Authorization header, so read the stream by hand.
  const response = await fetch('/api/events', { headers: { authorization: `Bearer ${token}` }, signal })
  if (!response.ok || !response.body) throw new Error(await response.text())

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    buffer += value
    const frames = buffer.split('\n\n')
    buffer = frames.pop() ?? ''
    for (const frame of frames) onEvent(JSON.parse(frame.replace(/^data: /, '')) as LoggedEvent)
  }
}

export async function sendDecision(token: string, decision: Decision): Promise<void> {
  const response = await fetch('/api/decision', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(decision),
  })
  if (!response.ok) throw new Error(await response.text())
}
