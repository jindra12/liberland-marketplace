import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import type { PayloadRequest } from 'payload'
import { ventureTestRpcEndpoint } from '@/endpoints/ventureChainIndex'
import {
  PUBLIC_TEST_RPC_CALLS_PER_MINUTE,
  PUBLIC_TEST_RPC_MAX_RESPONSE_BYTES,
} from '@/venture/constants'

describe('Public test RPC method boundaries', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    { method: 'hardhat_reset', params: [] },
    {
      method: 'hardhat_setBalance',
      params: ['0x1111111111111111111111111111111111111111', '0x0'],
    },
  ])('does not forward anonymous node administration: $method', async (input) => {
    const req = mockDeep<PayloadRequest>()
    req.user = null
    req.json = async () => ({ jsonrpc: '2.0', id: 1, ...input })
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json({ jsonrpc: '2.0', id: 1, result: true }))
    vi.stubGlobal('fetch', fetch)

    await ventureTestRpcEndpoint.handler(req)

    // No node is contacted, including when the local fork happens to be running.
    expect(fetch).not.toHaveBeenCalled()
  })

  it('continues forwarding a public chain identifier query to the fixed test node', async () => {
    const body = { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }
    const req = mockDeep<PayloadRequest>()
    req.user = null
    req.json = async () => body
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json({ jsonrpc: '2.0', id: 1, result: '0x7a69' }))
    vi.stubGlobal('fetch', fetch)

    const response = await ventureTestRpcEndpoint.handler(req)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ jsonrpc: '2.0', id: 1, result: '0x7a69' })
    expect(fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:8545',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }),
    )
  })

  it('counts every call of a batch and asks a busy client to retry later', async () => {
    const batch = Array.from({ length: 20 }, (_, id) => ({
      jsonrpc: '2.0',
      id,
      method: 'eth_chainId',
      params: [],
    }))
    const req = mockDeep<PayloadRequest>()
    req.user = null
    req.headers.get.mockReturnValue('192.0.2.10')
    req.json = async () => batch
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json([])),
    )
    const allowed = PUBLIC_TEST_RPC_CALLS_PER_MINUTE / batch.length
    const responses = await Promise.all(
      Array.from({ length: allowed }, () => ventureTestRpcEndpoint.handler(req)),
    )
    expect(responses.every((response) => response.status === 200)).toBe(true)
    await expect(ventureTestRpcEndpoint.handler(req)).rejects.toMatchObject({ status: 429 })
    expect(fetch).toHaveBeenCalledTimes(allowed)
  })

  it('stops reading an answer that is too large', async () => {
    const chunk = new Uint8Array(64 * 1024)
    const sent = { bytes: 0 }
    const body = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          if (sent.bytes >= PUBLIC_TEST_RPC_MAX_RESPONSE_BYTES * 2) {
            controller.close()
            return
          }
          sent.bytes += chunk.byteLength
          controller.enqueue(chunk)
        },
      },
      { highWaterMark: 0 },
    )
    const req = mockDeep<PayloadRequest>()
    req.user = null
    req.json = async () => ({ jsonrpc: '2.0', id: 1, method: 'eth_getLogs', params: [{}] })
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(body)))

    const response = await ventureTestRpcEndpoint.handler(req)

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('smaller') })
    expect(sent.bytes).toBeLessThan(PUBLIC_TEST_RPC_MAX_RESPONSE_BYTES + chunk.byteLength * 4)
  })
})
