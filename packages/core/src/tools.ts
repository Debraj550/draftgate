import { z } from 'zod'
import { PathDenied, type Workspace } from './workspace.js'

export type ToolCall = { id: string; name: string; input: unknown }
export type ToolResult = { id: string; ok: boolean; content: string }
export type ToolSpec = { name: string; description: string; inputSchema: Record<string, unknown> }

type Tool = {
  description: string
  input: z.ZodType
  run: (input: never, workspace: Workspace) => Promise<string>
  summary: (input: never) => string
}

const maxFile = 200_000
const maxResult = 60_000

const tool = <Input extends z.ZodType>(definition: {
  description: string
  input: Input
  summary: (input: z.infer<Input>) => string
  run: (input: z.infer<Input>, workspace: Workspace) => Promise<string>
}): Tool => definition

/** The agent's whole world. There is deliberately no shell and no network. */
const tools: Record<string, Tool> = {
  list_files: tool({
    description: 'List the files in the repository, optionally only those under one folder.',
    input: z.strictObject({ folder: z.string().optional() }),
    summary: ({ folder }) => folder ?? 'all files',
    run: async ({ folder }, workspace) => {
      const prefix = folder ? `${folder.replaceAll('\\', '/').replace(/^\.\/|\/+$/g, '')}/` : ''
      const files = (await workspace.list()).filter((file) => prefix === '/' || file.startsWith(prefix))
      return files.length > 0 ? files.join('\n') : 'No files found.'
    },
  }),
  read_file: tool({
    description: 'Read one text file.',
    input: z.strictObject({ path: z.string() }),
    summary: ({ path }) => path,
    run: ({ path }, workspace) => workspace.read(path),
  }),
  search: tool({
    description: 'Find a piece of text in the repository. Matches literally, ignoring case.',
    input: z.strictObject({ text: z.string().min(2) }),
    summary: ({ text }) => text,
    run: async ({ text }, workspace) => (await workspace.search(text)) || 'No matches.',
  }),
  edit_file: tool({
    description:
      'Replace text in an existing file. old_text must appear exactly once, so include enough lines around the change to make it unique.',
    input: z.strictObject({ path: z.string(), old_text: z.string().min(1), new_text: z.string() }),
    summary: ({ path }) => path,
    run: async ({ path, old_text, new_text }, workspace) => {
      const before = await workspace.read(path)
      const matches = before.split(old_text).length - 1
      if (matches !== 1) {
        throw new ToolError(`old_text appears ${matches} times in ${path}. It must appear exactly once.`)
      }
      // A function, so "$&" in new_text is not treated as a replacement pattern.
      await workspace.write(path, before.replace(old_text, () => new_text))
      return `Edited ${path}.`
    },
  }),
  write_file: tool({
    description: 'Create a file, or replace all of its content. Prefer edit_file for existing files.',
    input: z.strictObject({ path: z.string(), content: z.string().max(maxFile) }),
    summary: ({ path }) => path,
    run: async ({ path, content }, workspace) => {
      await workspace.write(path, content)
      return `Wrote ${path}.`
    },
  }),
}

class ToolError extends Error {}

export const toolSpecs: ToolSpec[] = Object.entries(tools).map(([name, { description, input }]) => {
  const { $schema: _, ...inputSchema } = z.toJSONSchema(input) as Record<string, unknown>
  return { name, description, inputSchema }
})

/**
 * Runs one call from the model. Whatever is wrong with it comes back as a result the
 * model can read and correct, so one bad call never ends a run.
 */
export async function useTool(
  call: ToolCall,
  workspace: Workspace,
): Promise<ToolResult & { summary: string }> {
  const failed = (content: string, summary = '') => ({ id: call.id, ok: false, content, summary })

  const definition = Object.hasOwn(tools, call.name) ? tools[call.name] : undefined
  if (!definition) return failed(`There is no tool called "${call.name}".`, call.name)

  const parsed = definition.input.safeParse(call.input)
  if (!parsed.success) return failed(`Invalid input:\n${z.prettifyError(parsed.error)}`)

  const input = parsed.data as never
  const summary = definition.summary(input)
  try {
    const content = await definition.run(input, workspace)
    return {
      id: call.id,
      ok: true,
      summary,
      content:
        content.length > maxResult
          ? `${content.slice(0, maxResult)}\n\n[Cut off here. ${content.length - maxResult} more characters.]`
          : content,
    }
  } catch (error) {
    if (error instanceof PathDenied || error instanceof ToolError) return failed(error.message, summary)
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return failed('That file does not exist.', summary)
    if (code === 'EISDIR') return failed('That is a folder. Use list_files.', summary)
    throw error
  }
}
