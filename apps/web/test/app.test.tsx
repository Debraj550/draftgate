import type { LoggedEvent } from '@draftgate/core/state'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../src/app'
import { untilReview } from '../src/demo'

const approve = () => screen.findByRole('button', { name: 'Approve and create branch' })

describe('the recorded demo', () => {
  it('shows both drafts, the blocked edit and the failed check', async () => {
    render(<App token={null} />)
    await approve()
    expect(screen.getByRole('heading', { name: 'Draft 2' })).toBeVisible()
    expect(screen.getByText('scripts/check-money.js is protected and cannot be changed by the agent')).toBeVisible()
    const first = screen.getByRole('list', { name: 'Checks on draft 1' })
    expect(within(first).getByText(/Failed in/)).toBeVisible()
    expect(within(first).getByText(/Use roundCents/)).toBeVisible()
  })

  it('names the branch after approval and takes the buttons away', async () => {
    render(<App token={null} />)
    await userEvent.click(await approve())
    expect(screen.getByRole('status')).toHaveTextContent('Approved')
    expect(screen.getAllByText(/^(git merge )?draftgate\/[0-9a-f]+$/)).toHaveLength(2)
    expect(screen.queryByRole('region', { name: 'Your decision' })).not.toBeInTheDocument()
  })

  it('explains that a recording cannot be changed, and keeps the note', async () => {
    render(<App token={null} />)
    await approve()
    await userEvent.click(screen.getByRole('button', { name: 'Ask for changes' }))
    const note = screen.getByLabelText('What should change?')
    expect(screen.getByRole('button', { name: 'Send to the agent' })).toBeDisabled()
    await userEvent.type(note, 'Rename it')
    await userEvent.click(screen.getByRole('button', { name: 'Send to the agent' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot be changed')
    expect(note).toHaveValue('Rename it')
  })
})

describe('a live run', () => {
  afterEach(() => vi.unstubAllGlobals())

  function connect(events: LoggedEvent[], decision = new Response('OK', { status: 202 })) {
    const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
    const bytes = new TextEncoder().encode(body)
    const calls: { url: string; init: RequestInit }[] = []
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      calls.push({ url, init })
      if (url === '/api/decision') return Promise.resolve(decision)
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          // Split in odd places, as a network would.
          for (let i = 0; i < bytes.length; i += 700) controller.enqueue(bytes.slice(i, i + 700))
        },
      })
      return Promise.resolve(new Response(stream))
    })
    return calls
  }

  it('approves exactly the version on screen', async () => {
    const calls = connect(untilReview)
    render(<App token="secret" />)
    await userEvent.click(await approve())

    const shown = untilReview.find((event) => event.type === 'review.ready')
    const sent = calls.find(({ url }) => url === '/api/decision')
    expect(sent?.init.headers).toMatchObject({ authorization: 'Bearer secret' })
    expect(JSON.parse(sent?.init.body as string)).toEqual({ type: 'approve', tree: shown?.tree })
  })

  it('shows why a decision was refused', async () => {
    connect(untilReview, new Response('There is nothing to review right now', { status: 409 }))
    render(<App token="secret" />)
    await userEvent.click(await approve())
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing to review')
  })

  it('offers no way to approve before the checks pass', async () => {
    connect(untilReview.slice(0, -1))
    render(<App token="secret" />)
    expect(await screen.findByText(/once every check passes/)).toBeVisible()
    await screen.findByRole('heading', { name: 'Draft 2' })
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument()
  })
})
