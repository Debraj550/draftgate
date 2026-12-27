import type { Usage } from './events.js'
import type { ToolCall, ToolResult, ToolSpec } from './tools.js'

export type ModelInput =
  | { type: 'message'; text: string }
  | { type: 'tool_results'; results: ToolResult[] }

export type ModelTurn = {
  text: string
  /** Empty when the model considers its work done. */
  toolCalls: ToolCall[]
  usage: Usage
}

/** One conversation. It keeps its own history, which only ever grows. */
export interface ModelSession {
  send(input: ModelInput, signal?: AbortSignal): Promise<ModelTurn>
}

export interface Model {
  readonly name: string
  start(options: { system: string; tools: ToolSpec[] }): ModelSession
}
