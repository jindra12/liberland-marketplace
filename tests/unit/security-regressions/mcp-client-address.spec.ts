import { beforeEach, describe, expect, it, vi } from 'vitest'

import { POST } from '@/app/api/mcp/route'

const { graphqlPost } = vi.hoisted(() => ({
  graphqlPost: vi.fn<(request: Request) => Promise<Response>>(),
}))
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('@payloadcms/next/routes', () => ({ GRAPHQL_POST: () => graphqlPost }))

const readCart = (address: string) =>
  POST(
    new Request('https://backend.example/api/mcp', {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'x-real-ip': address,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'cart_get', arguments: { secret: 'fixture-cart' } },
      }),
    }),
  )

describe('MCP client address', () => {
  beforeEach(() => {
    graphqlPost.mockImplementation(async () =>
      Response.json({ data: { Carts: { docs: [{ id: 'cart' }] } } }),
    )
  })

  it('runs the GraphQL request of a tool call under the address of the agent that called it', async () => {
    const addresses = ['203.0.113.21', '203.0.113.22']
    const responses = await Promise.all(addresses.map(readCart))
    expect(responses.map((response) => response.status)).toEqual([200, 200])
    expect(
      graphqlPost.mock.calls.map(([request]) => request.headers.get('x-real-ip')).sort(),
    ).toEqual(addresses)
  })
})
