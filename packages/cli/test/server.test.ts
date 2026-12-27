import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { serveReview, type ReviewServer } from '../src/server.js'

const tree = 'a'.repeat(40)
let server: ReviewServer
let webRoot: string
let base: string
let auth: { authorization: string }

beforeEach(async () => {
  webRoot = await mkdtemp(path.join(tmpdir(), 'draftgate-web-'))
  await writeFile(path.join(webRoot, 'index.html'), '<h1>Review</h1>')
  server = await serveReview(webRoot)
  const url = new URL(server.url)
  base = url.origin
  auth = { authorization: `Bearer ${url.hash.replace('#token=', '')}` }
})
afterEach(async () => {
  await server.close()
  await rm(webRoot, { recursive: true, force: true })
})

const decide = (body: unknown, headers: Record<string, string> = auth) =>
  fetch(`${base}/api/decision`, { method: 'POST', headers, body: JSON.stringify(body) })

describe('review server', () => {
  it('passes one decision to the run, once', async () => {
    const decision = server.nextDecision(new AbortController().signal)
    expect((await decide({ type: 'approve', tree })).status).toBe(202)
    expect(await decision).toEqual({ type: 'approve', tree })
    expect((await decide({ type: 'approve', tree })).status).toBe(409)
  })

  it('refuses decisions without the token, and leaves the review open', async () => {
    let decided = false
    const stop = new AbortController()
    server.nextDecision(stop.signal).then(
      () => (decided = true),
      () => {},
    )
    expect((await decide({ type: 'approve', tree }, {})).status).toBe(401)
    expect((await decide({ type: 'approve', tree }, { authorization: 'Bearer guess' })).status).toBe(401)
    expect(decided).toBe(false)
    stop.abort()
  })

  it('refuses requests addressed to another host, as in DNS rebinding', async () => {
    const status = await new Promise((resolve, reject) => {
      request(base, { headers: { ...auth, host: 'evil.example' } }, (response) => {
        response.resume()
        resolve(response.statusCode)
      })
        .on('error', reject)
        .end()
    })
    expect(status).toBe(403)
  })

  it.each([{ type: 'approve' }, { type: 'approve', tree: 'main' }, { type: 'changes', note: '  ' }, 'nope'])(
    'rejects the malformed decision %j',
    async (body) => {
      expect((await decide(body)).status).toBe(400)
    },
  )

  it('replays earlier events to a page that opens late, then streams new ones', async () => {
    server.publish({ type: 'model.said', text: 'early', seq: 0, at: 0 })
    const response = await fetch(`${base}/api/events`, { headers: auth })
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    expect((await reader.read()).value).toContain('early')
    server.publish({ type: 'model.said', text: 'late', seq: 1, at: 0 })
    expect((await reader.read()).value).toContain('late')
    await reader.cancel()
  })

  it('serves the app and nothing outside its folder', async () => {
    expect(await (await fetch(base)).text()).toContain('Review')
    expect((await fetch(`${base}/..%2f..%2fpackage.json`)).status).toBe(404)
    expect((await fetch(`${base}/%2e%2e/secret.html`)).status).toBe(404)
  })
})
