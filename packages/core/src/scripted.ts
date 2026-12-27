import { z } from 'zod'
import { noUsage } from './events.js'
import { RunFailure } from './failure.js'
import type { Model, ModelInput } from './model.js'

const Turn = z.strictObject({
  say: z.string().default(''),
  use: z.array(z.strictObject({ tool: z.string(), input: z.unknown() })).default([]),
})

export const Script = z.strictObject({ turns: z.array(Turn).min(1) })
export type Script = z.input<typeof Script>

/**
 * Plays back fixed turns in place of a real model, so tests and the demo need no key,
 * cost nothing and always do the same thing. Everything around it is the real engine.
 */
export function scripted(script: Script, seen: ModelInput[] = []): Model {
  const { turns } = Script.parse(script)
  return {
    name: 'scripted',
    start() {
      let next = 0
      return {
        send(input) {
          seen.push(input)
          const turn = turns[next++]
          if (!turn) {
            return Promise.reject(new RunFailure('model_stopped', 'The script has no more turns.'))
          }
          return Promise.resolve({
            text: turn.say,
            toolCalls: turn.use.map(({ tool, input }, i) => ({ id: `${next}-${i}`, name: tool, input })),
            usage: noUsage,
          })
        },
      }
    },
  }
}
