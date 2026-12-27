import { z } from 'zod'
import { RunFailure } from './failure.js'

export const configFile = 'draftgate.json'

const Command = z.strictObject({
  name: z.string().min(1),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  timeoutSeconds: z.number().int().positive().max(3600).default(120),
})

const Config = z.strictObject({
  /** Files the agent must read and follow. They are sent as instructions. */
  rules: z.array(z.string()).default(['AGENTS.md']),
  /** Runs once in the isolated copy, for example to install dependencies. */
  setup: z.array(Command).default([]),
  /** Must all pass before a person is asked to review. */
  checks: z.array(Command).min(1, 'add at least one check'),
  /** Extra globs the agent may read but never write. */
  protected: z.array(z.string()).default([]),
  limits: z
    .strictObject({
      attempts: z.number().int().min(1).max(10).default(3),
      turns: z.number().int().min(1).max(500).default(60),
      tokens: z.number().int().min(1000).default(1_500_000),
    })
    .prefault({}),
})

export type Command = z.infer<typeof Command>
export type Config = z.infer<typeof Config>

export function parseConfig(source: string): Config {
  let json: unknown
  try {
    json = JSON.parse(source)
  } catch (cause) {
    throw new RunFailure('config', `${configFile} is not valid JSON`, { cause })
  }
  const parsed = Config.safeParse(json)
  if (!parsed.success) {
    throw new RunFailure('config', `${configFile} is invalid:\n${z.prettifyError(parsed.error)}`)
  }
  return parsed.data
}

/**
 * An agent that can edit its own rules, checks or CI can pass by moving the goalposts,
 * and one that can edit .gitignore can hide files from the diff a person reviews.
 */
export function protectedGlobs(config: Config) {
  return [
    configFile,
    '**/.gitignore',
    '**/.gitattributes',
    '**/.gitmodules',
    '.github/**',
    ...config.rules,
    ...config.protected,
  ]
}
