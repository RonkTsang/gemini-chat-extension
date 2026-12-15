import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  GEMINI_RPC_BRIDGE_SOURCE,
  GEMINI_RPC_PROTOCOL_VERSION,
} from './config'
import { createGeminiRpcClient, geminiRpcClient } from './client'

function dispatchReady(): void {
  window.dispatchEvent(new MessageEvent('message', {
    source: window,
    origin: window.location.origin,
    data: {
      source: GEMINI_RPC_BRIDGE_SOURCE,
      protocolVersion: GEMINI_RPC_PROTOCOL_VERSION,
      type: 'ready',
    },
  }))
}

describe('Gemini RPC client', () => {
  const clients = [geminiRpcClient]

  afterEach(() => {
    for (const client of clients.splice(0)) {
      client.dispose()
    }
    vi.restoreAllMocks()
  })

  it('unblocks a waiting client after the Main World runtime replies ready', async () => {
    const client = createGeminiRpcClient(window)
    clients.push(client)

    const ready = client.ensureReady()
    dispatchReady()

    await expect(ready).resolves.toBe(true)
  })

  it('returns a not-sent abort result before it posts an operation', async () => {
    const client = createGeminiRpcClient(window)
    clients.push(client)
    const controller = new AbortController()
    controller.abort()

    await expect(client.execute('conversation.delete', {}, {
      signal: controller.signal,
    })).resolves.toEqual({
      ok: false,
      code: 'aborted',
      outcome: 'not-sent',
    })
  })

  it('does not post the operation when cancelled during the readiness step', async () => {
    const client = createGeminiRpcClient(window)
    clients.push(client)
    const post = vi.spyOn(window, 'postMessage')
    const controller = new AbortController()

    const result = client.execute('conversation.delete', {}, { signal: controller.signal })
    dispatchReady()
    controller.abort()

    await expect(result).resolves.toEqual({ ok: false, code: 'aborted', outcome: 'not-sent' })
    expect(post.mock.calls.map(([message]) => message.type)).toEqual(['ping'])
  })
})
