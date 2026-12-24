import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CLIENT_REQUESTS_PER_MINUTE, MCP_MAX_REQUEST_BYTES } from '@/security/constants'
import { POST } from '@/app/api/mcp/route'
import { createBackendMcpServer } from '@/mcp/server'

vi.mock('@/mcp/server', () => ({ createBackendMcpServer: vi.fn() }))

const callEcho = (id: number) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name: 'echo', arguments: {} },
})

const post = (client: string, body: string) =>
  POST(
    new Request('https://backend.example/api/mcp', {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'x-real-ip': client,
      },
      body,
    }),
  )

describe('MCP batch accounting', () => {
  const echo = vi.fn()

  beforeEach(() => {
    vi.stubEnv('VERCEL', '0')
    echo.mockResolvedValue({ content: [{ type: 'text', text: 'ok' }] })
    vi.mocked(createBackendMcpServer).mockImplementation(() => {
      const server = new McpServer({ name: 'fixture', version: '1.0.0' })
      server.registerTool('echo', { description: 'Answers.' }, () => echo())
      return server
    })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.clearAllMocks()
  })

  it('answers every call of a batch', async () => {
    const response = await post('192.0.2.1', JSON.stringify([callEcho(1), callEcho(2), callEcho(3)]))
    expect(response.status).toBe(200)
    expect(await response.json()).toHaveLength(3)
  })

  it('counts each message of a batch as a request of its own', async () => {
    const batch = JSON.stringify(Array.from({ length: 50 }, (_, index) => callEcho(index)))
    const allowed = Math.floor(CLIENT_REQUESTS_PER_MINUTE / 50)
    const responses = await Array.from({ length: allowed + 1 }).reduce<Promise<Response[]>>(
      async (previous) => [...(await previous), await post('192.0.2.2', batch)],
      Promise.resolve([]),
    )
    expect(responses.map((response) => response.status)).toEqual([
      ...Array.from({ length: allowed }, () => 200),
      429,
    ])
    expect(responses[allowed].headers.get('Retry-After')).toBeTruthy()
    expect(echo).toHaveBeenCalledTimes(allowed * 50)
  })

  it('answers a batch that also cancels one of its own calls', async () => {
    const cancel = {
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 1 },
    }
    const response = await post('192.0.2.3', JSON.stringify([callEcho(1), cancel]))
    expect(response.status).toBe(200)
  })

  it('explains a body that is too large or not JSON', async () => {
    const large = await post('192.0.2.4', JSON.stringify('x'.repeat(MCP_MAX_REQUEST_BYTES)))
    expect(large.status).toBe(413)
    expect(await large.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 }, id: null })
    const invalid = await post('192.0.2.4', '{')
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ error: { code: -32700 } })
  })
})
