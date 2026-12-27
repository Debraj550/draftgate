import Anthropic from '@anthropic-ai/sdk'
import { RunFailure } from './failure.js'
import type { Model, ModelInput } from './model.js'

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam

export function claude({
  model = 'claude-opus-5-6',
  effort = 'medium',
  client = new Anthropic(),
}: {
  model?: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  client?: Pick<Anthropic, 'beta'>
} = {}): Model {
  return {
    name: model,
    start({ system, tools }) {
      // Append-only. Editing earlier turns would lose the prompt cache and can make
      // the API reject the model's own reasoning blocks.
      const messages: MessageParam[] = []

      return {
        async send(input, signal) {
          messages.push(toMessage(input))
          const response = await request()
          messages.push({ role: 'assistant', content: response.content })

          const toolCalls = response.content
            .filter((block) => block.type === 'tool_use')
            .map(({ id, name, input }) => ({ id, name, input }))

          // Any other stop can leave a half-written tool call, which must never run.
          if (response.stop_reason !== 'tool_use' && response.stop_reason !== 'end_turn') {
            throw new RunFailure('model_stopped', explainStop(response.stop_reason))
          }
          return {
            text: response.content
              .filter((block) => block.type === 'text')
              .map((block) => block.text)
              .join('\n')
              .trim(),
            toolCalls: response.stop_reason === 'tool_use' ? toolCalls : [],
            usage: {
              inputTokens: response.usage.input_tokens,
              outputTokens: response.usage.output_tokens,
              cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
              cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
            },
          }

          async function request(retries = 2): Promise<Anthropic.Beta.Messages.BetaMessage> {
            try {
              return await client.beta.messages
                .stream(
                  {
                    model,
                    max_tokens: 64_000,
                    output_config: { effort },
                    cache_control: { type: 'ephemeral' },
                    system,
                    tools: tools.map(({ name, description, inputSchema }) => ({
                      name,
                      description,
                      // Large files arrive as they are written. Input is validated in useTool.
                      eager_input_streaming: true,
                      input_schema: { type: 'object' as const, ...inputSchema },
                    })),
                    messages,
                    // If a safety check declines a turn, let another model answer it.
                    betas: ['server-side-fallback-2026-07-01'],
                    fallbacks: 'default',
                  },
                  signal ? { signal } : {},
                )
                .finalMessage()
            } catch (error) {
              if (signal?.aborted) throw new RunFailure('cancelled', 'Cancelled', { cause: error })
              // The SDK already retries API errors. What is left is a dropped stream or
              // tool input that could not be parsed, and asking again fixes those.
              if (!(error instanceof Anthropic.APIError) && retries > 0) return request(retries - 1)
              throw new RunFailure('model_error', explainError(error), { cause: error })
            }
          }
        },
      }
    },
  }
}

function toMessage(input: ModelInput): MessageParam {
  if (input.type === 'message') return { role: 'user', content: input.text }
  return {
    role: 'user',
    content: input.results.map(({ id, ok, content }) => ({
      type: 'tool_result' as const,
      tool_use_id: id,
      content,
      is_error: !ok,
    })),
  }
}

function explainStop(reason: string | null) {
  if (reason === 'max_tokens') return 'The model’s answer was too long and was cut off.'
  if (reason === 'refusal') return 'The model declined to work on this task.'
  return `The model stopped early (${reason ?? 'no reason given'}).`
}

function explainError(error: unknown) {
  if (error instanceof Anthropic.AuthenticationError) {
    return 'Claude rejected the credentials. Sign in with `ant auth login`, or set ANTHROPIC_API_KEY.'
  }
  if (error instanceof Anthropic.RateLimitError) return 'Claude’s rate limit was reached. Try again shortly.'
  if (error instanceof Anthropic.APIError) return `The Claude API returned an error: ${error.message}`
  return `Could not reach Claude: ${error instanceof Error ? error.message : String(error)}`
}
