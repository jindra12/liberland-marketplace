import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { DELETE, GET, POST } from '@/app/api/mcp/route'
import { createBackendMcpServer } from '@/mcp/server'

vi.mock('@/mcp/server', () => ({ createBackendMcpServer: vi.fn() }))
vi.mock('@/app/api/mcp/constants', () => ({ MCP_ANSWER_DEADLINE_MS: 50 }))

const postMessage = (method: string, signal?: AbortSignal) =>
  POST(
    new Request('https://backend.example/api/mcp', {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { name: 'slow', arguments: {} } }),
      signal,
    }),
  )

describe('MCP HTTP request lifecycle', () => {
  const onclose = vi.fn()

  beforeEach(() => {
    vi.mocked(createBackendMcpServer).mockImplementation(() => {
      const server = new McpServer({ name: 'fixture', version: '1.0.0' })
      server.registerTool('slow', { description: 'Never answers.' }, () => new Promise(() => undefined))
      server.server.onclose = onclose
      return server
    })
  })
  afterEach(() => vi.clearAllMocks())

  it.each([
    { method: 'GET', handler: GET },
    { method: 'DELETE', handler: DELETE },
  ])('points $method callers to POST without starting a server', async ({ handler }) => {
    const response = await handler()
    expect(response.status).toBe(405)
    expect(response.headers.get('Allow')).toBe('POST')
    expect(await response.json()).toMatchObject({
      jsonrpc: '2.0',
      error: { message: expect.stringContaining('POST') },
      id: null,
    })
    expect(createBackendMcpServer).not.toHaveBeenCalled()
  })

  it('closes the server once the answer is ready', async () => {
    const response = await postMessage('tools/list')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ id: 1, result: { tools: [{ name: 'slow' }] } })
    expect(onclose).toHaveBeenCalledTimes(1)
  })

  it('answers a call that takes too long and closes its server', async () => {
    const response = await postMessage('tools/call')
    expect(response.status).toBe(504)
    expect(await response.json()).toMatchObject({
      error: { message: expect.stringContaining('may still finish') },
    })
    expect(onclose).toHaveBeenCalledTimes(1)
  })

  it('closes the server when the caller disconnects', async () => {
    const caller = new AbortController()
    const response = postMessage('tools/call', caller.signal)
    caller.abort()
    await response
    expect(onclose).toHaveBeenCalledTimes(1)
  })
})
