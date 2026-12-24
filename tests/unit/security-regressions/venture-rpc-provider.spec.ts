import { afterEach, describe, expect, it, vi } from 'vitest'
import { MaxBufferError } from 'get-stream'
import { INDEX_MAX_LOG_BYTES } from '@/venture/constants'
import { VentureRpcProvider } from '@/venture/rpcProvider'

const answerWith = (body: string, status = 200) =>
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof globalThis.fetch>().mockImplementation(async () => new Response(body, { status })),
  )

const readLogs = () =>
  new VentureRpcProvider({ url: 'https://rpc.example', skipFetchSetup: true }, 1).getLogs({
    address: `0x${'11'.repeat(20)}`,
    fromBlock: 1,
    toBlock: 2,
  })

const log = {
  address: `0x${'11'.repeat(20)}`,
  blockHash: `0x${'22'.repeat(32)}`,
  blockNumber: '0x1',
  data: '0x1234',
  logIndex: '0x0',
  topics: [],
  transactionHash: `0x${'33'.repeat(32)}`,
  transactionIndex: '0x0',
}

describe('Venture event queries', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('returns the events of a normal answer', async () => {
    answerWith(JSON.stringify({ jsonrpc: '2.0', id: 1, result: [log] }))
    expect(await readLogs()).toMatchObject([{ blockNumber: 1, data: '0x1234' }])
    const [url, init] = vi.mocked(fetch).mock.calls[0]
    expect(url).toBe('https://rpc.example')
    expect(JSON.parse(String(init?.body))).toMatchObject({
      method: 'eth_getLogs',
      params: [{ fromBlock: '0x1', toBlock: '0x2' }],
    })
  })

  it('stops reading an answer beyond the size limit', async () => {
    answerWith(' '.repeat(INDEX_MAX_LOG_BYTES + 1))
    await expect(readLogs()).rejects.toBeInstanceOf(MaxBufferError)
  })

  it('reports a refused query', async () => {
    answerWith(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'range too large' } }))
    await expect(readLogs()).rejects.toThrow('range too large')
    answerWith('', 503)
    await expect(readLogs()).rejects.toThrow('503')
  })
})
