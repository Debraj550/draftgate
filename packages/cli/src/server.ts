import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { Decision, LoggedEvent } from '@draftgate/core'
import { z } from 'zod'

const DecisionInput = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('approve'), tree: z.string().regex(/^[0-9a-f]{40,64}$/) }),
  z.strictObject({ type: z.literal('changes'), note: z.string().trim().min(1).max(10_000) }),
  z.strictObject({ type: z.literal('reject'), reason: z.string().max(10_000).optional() }),
])

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

export type ReviewServer = {
  url: string
  publish: (event: LoggedEvent) => void
  /** Resolves with the next decision made in the browser. */
  nextDecision: (signal: AbortSignal) => Promise<Decision>
  close: () => Promise<void>
}

/**
 * Serves the review screen on this computer only. Approving code is a real action, so
 * every API call needs a one-time token that other sites and users do not have.
 */
export async function serveReview(webRoot: string, port = 0): Promise<ReviewServer> {
  const token = randomBytes(24).toString('base64url')
  const events: LoggedEvent[] = []
  const listeners = new Set<ServerResponse>()
  let waiting: ((decision: Decision) => void) | undefined

  const server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500)
      response.end()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const origin = `127.0.0.1:${(server.address() as AddressInfo).port}`

  async function handle(request: IncomingMessage, response: ServerResponse) {
    // A site that points its own domain at 127.0.0.1 still sends its own name here.
    if (request.headers.host !== origin) return send(response, 403, 'Wrong host')
    const { pathname } = new URL(request.url ?? '/', `http://${origin}`)

    if (pathname.startsWith('/api/')) {
      if (!isAuthorized(request)) return send(response, 401, 'Open the link DraftGate printed')
      if (request.method === 'GET' && pathname === '/api/events') return stream(request, response)
      if (request.method === 'POST' && pathname === '/api/decision') return decide(request, response)
      return send(response, 404, 'Not found')
    }
    if (request.method !== 'GET') return send(response, 405, 'Method not allowed')
    return serveFile(pathname, response)
  }

  function isAuthorized(request: IncomingMessage) {
    const given = Buffer.from(request.headers.authorization ?? '')
    const wanted = Buffer.from(`Bearer ${token}`)
    return given.length === wanted.length && timingSafeEqual(given, wanted)
  }

  /** Everything so far, then everything as it happens, as server-sent events. */
  function stream(request: IncomingMessage, response: ServerResponse) {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    for (const event of events) response.write(frame(event))
    listeners.add(response)
    request.on('close', () => listeners.delete(response))
  }

  async function decide(request: IncomingMessage, response: ServerResponse) {
    let body = ''
    for await (const chunk of request as AsyncIterable<Buffer>) {
      body += chunk.toString('utf8')
      if (body.length > 64_000) return send(response, 413, 'Too long')
    }
    const decision = DecisionInput.safeParse(parseJson(body))
    if (!decision.success) return send(response, 400, z.prettifyError(decision.error))
    if (!waiting) return send(response, 409, 'There is nothing to review right now')
    waiting(decision.data)
    return send(response, 202, 'OK')
  }

  async function serveFile(pathname: string, response: ServerResponse) {
    const file = path.join(webRoot, pathname === '/' ? 'index.html' : decodeURIComponent(pathname))
    const type = types[path.extname(file)]
    if (!type || !file.startsWith(webRoot + path.sep)) return send(response, 404, 'Not found')
    const content = await readFile(file).catch(() => null)
    if (!content) return send(response, 404, 'Not found')
    response.writeHead(200, {
      'content-type': type,
      'content-security-policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    })
    response.end(content)
  }

  return {
    // After "#", so the token never appears in a request line or a server log.
    url: `http://${origin}/#token=${token}`,
    publish(event) {
      events.push(event)
      for (const listener of listeners) listener.write(frame(event))
    },
    nextDecision: (signal) =>
      new Promise((resolve, reject) => {
        const cancel = () => {
          waiting = undefined
          reject(new Error('Cancelled'))
        }
        signal.addEventListener('abort', cancel, { once: true })
        waiting = (decision) => {
          waiting = undefined
          signal.removeEventListener('abort', cancel)
          resolve(decision)
        }
      }),
    async close() {
      for (const listener of listeners) listener.end()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

const frame = (event: LoggedEvent) => `data: ${JSON.stringify(event)}\n\n`

function send(response: ServerResponse, status: number, text: string) {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(text)
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
