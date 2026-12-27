import { createInterface } from 'node:readline/promises'
import { stripVTControlCharacters, styleText } from 'node:util'
import type { Decision, LoggedEvent, Review } from '@draftgate/core'

type Style = Parameters<typeof styleText>[0]
const paint = (style: Style, text: string) => styleText(style, text)
const print = (text = '') => process.stdout.write(`${text}\n`)

/** Text from the model or a check could contain codes that rewrite what is on screen. */
const clean = (text: string) => stripVTControlCharacters(text).replaceAll('\r', '')
const indent = (text: string) => clean(text).replace(/^/gm, '    ')

const verbs: Record<string, string> = {
  list_files: 'list',
  read_file: 'read',
  search: 'search',
  edit_file: 'edit',
  write_file: 'write',
}

export function printEvent(event: LoggedEvent) {
  switch (event.type) {
    case 'run.started':
      print(paint('bold', clean(event.task)))
      return print(paint('dim', `${event.model}, starting from ${event.base.slice(0, 8)}\n`))
    case 'model.said':
      return print(`${indent(event.text)}\n`)
    case 'tool.used': {
      const line = `${(verbs[event.tool] ?? clean(event.tool)).padEnd(7)}${clean(event.summary)}`
      return print(event.ok ? `  ${paint('dim', line)}` : `  ${paint('yellow', line)}\n${indent(event.error ?? '')}`)
    }
    case 'draft.ready':
      return print(`\n${paint('bold', `Checking draft ${event.attempt}`)}`)
    case 'check.finished': {
      const time = paint('dim', `${(event.durationMs / 1000).toFixed(1)}s`)
      if (event.ok) return print(`  ${paint('green', 'pass')}  ${event.name}  ${time}`)
      return print(`  ${paint('red', 'fail')}  ${event.name}  ${time}\n${indent(event.output)}`)
    }
    case 'attempt.failed':
      return print(paint('dim', '\nSending the failures back to the agent\n'))
    case 'run.approved':
      print(`\n${paint('green', 'Approved.')} The change is on branch ${paint('bold', event.branch)}`)
      return print(paint('dim', `Merge it with: git merge ${event.branch}`))
    case 'run.rejected':
      return print('\nRejected. Nothing was kept.')
    case 'run.failed':
      return print(`\n${paint('red', 'Stopped.')} ${clean(event.message)}`)
    case 'usage':
    case 'check.started':
    case 'review.ready':
    case 'review.changes':
      return
  }
}

export function printReview({ files, flags }: Review) {
  for (const file of files) {
    print(`\n${paint('bold', clean(file.path))} ${paint('dim', `(${file.status})`)}`)
    if (file.binary) print('  Binary file')
    for (const hunk of file.hunks) {
      print(paint('cyan', clean(hunk.header)))
      for (const { kind, text } of hunk.lines) {
        if (kind === 'add') print(paint('green', `+${clean(text)}`))
        else if (kind === 'remove') print(paint('red', `-${clean(text)}`))
        else print(` ${clean(text)}`)
      }
    }
  }
  if (flags.length > 0) print(`\n${paint('yellow', 'Look closely at')}`)
  for (const { path, line, message } of flags) print(`  ${clean(path)}${line ? `:${line}` : ''}  ${message}`)
}

export async function askInTerminal(review: Review, signal: AbortSignal): Promise<Decision> {
  printReview(review)
  if (!process.stdin.isTTY) {
    throw new Error('A person has to review this. Run DraftGate in a terminal, or use --ui.')
  }
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    for (;;) {
      const answer = (await prompt.question('\n[a]pprove, ask for [c]hanges or [r]eject? ', { signal }))
        .trim()
        .toLowerCase()
      if (answer === 'a' || answer === 'approve') return { type: 'approve', tree: review.tree }
      if (answer === 'r' || answer === 'reject') return { type: 'reject' }
      if (answer === 'c' || answer === 'changes') {
        const note = (await prompt.question('What should change? ', { signal })).trim()
        if (note) return { type: 'changes', note }
      }
    }
  } finally {
    prompt.close()
  }
}
