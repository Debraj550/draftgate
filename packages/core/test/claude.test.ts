import type Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import { claude } from '../src/claude.js'
import { toolSpecs } from '../src/tools.js'

type Request = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming
type Reply = { stop_reason: string; content: object[] } | Error

/** Stands in for the SDK and records what would have been sent. */
function fake(replies: Reply[]) {
  const requests: Request[] = []
  const client = {
    beta: {
      messages: {
        stream(body: Request) {
          requests.push(structuredClone(body))
          const reply = replies.shift()
          return {
            finalMessage: () =>
              reply instanceof Error
                ? Promise.reject(reply)
                : Promise.resolve({ ...reply, usage: { input_tokens: 10, output_tokens: 2 } }),
          }
        },
      },
    },
  } as unknown as Pick<Anthropic, 'beta'>
  const session = claude({ client }).start({ system: 'rules', tools: toolSpecs })
  return { session, requests }
}

const call = { type: 'tool_use', id: 'a', name: 'read_file', input: { path: 'x' } }

describe('claude', () => {
  it('sends tool results back in one message and never rewrites history', async () => {
    const thinking = { type: 'thinking', thinking: '', signature: 'signed' }
    const { session, requests } = fake([
      { stop_reason: 'tool_use', content: [thinking, call, { ...call, id: 'b' }] },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] },
    ])
    const first = await session.send({ type: 'message', text: 'task' })
    expect(first.toolCalls.map(({ id }) => id)).toEqual(['a', 'b'])

    const results = [
      { id: 'a', ok: true, content: 'text' },
      { id: 'b', ok: false, content: 'missing' },
    ]
    expect(await session.send({ type: 'tool_results', results })).toMatchObject({ text: 'Done.', toolCalls: [] })

    const [before, after] = requests.map(({ messages }) => messages)
    expect(after?.slice(0, 1)).toEqual(before)
    expect(after?.[1]).toEqual({ role: 'assistant', content: [thinking, call, { ...call, id: 'b' }] })
    expect(after?.[2]?.content).toMatchObject([
      { tool_use_id: 'a', is_error: false },
      { tool_use_id: 'b', is_error: true },
    ])
  })

  it.each(['max_tokens', 'refusal', 'schema_enforcement_failed'])(
    'does not act on tool calls when the model stopped with %s',
    async (stop_reason) => {
      const { session } = fake([{ stop_reason, content: [call] }])
      await expect(session.send({ type: 'message', text: 'task' })).rejects.toMatchObject({
        code: 'model_stopped',
      })
    },
  )

  it('asks again when a stream breaks, but not for ever', async () => {
    const drop = () => new Error('socket closed')
    const ok = { stop_reason: 'end_turn', content: [] }
    const recovers = fake([drop(), ok])
    await recovers.session.send({ type: 'message', text: 'task' })
    expect(recovers.requests).toHaveLength(2)

    const fails = fake([drop(), drop(), drop(), ok])
    await expect(fails.session.send({ type: 'message', text: 'task' })).rejects.toMatchObject({ code: 'model_error' })
  })
})
