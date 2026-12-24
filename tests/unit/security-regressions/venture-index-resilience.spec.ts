import { describe, expect, it, vi } from 'vitest'
import { StaticJsonRpcProvider } from '@ethersproject/providers'
import { MaxBufferError } from 'get-stream'
import {
  INDEX_MAX_NEW_POOLS,
  INDEX_MAX_POOLS,
  INDEX_MAX_PROPOSAL_BYTES,
  INDEX_MAX_PROPOSALS,
  INDEX_MAX_SYMBOL_LENGTH,
  INDEX_SHORTENED_PROPOSAL_NOTICE,
  INDEX_TOKEN_BATCH_SIZE,
  MAX_CONTRACT_DEPLOYMENTS,
  VENTURE_INDEX_CACHE_MAX_BYTES,
  ZERO_ADDRESS,
} from '@/venture/constants'
import { mergeDeploymentRecords } from '@/venture/deploymentUtils'
import { fitProposals, syncVentureIndex } from '@/venture/indexUtils'
import {
  createProposalEvent,
  createProposals,
  createVentureIndexFixture,
  encodeProposal,
} from './venture-index/utils'

vi.mock('@ethersproject/contracts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ethersproject/contracts')>()),
  Contract: vi.fn(),
}))
vi.mock('@ethersproject/providers', () => ({ StaticJsonRpcProvider: vi.fn() }))

describe('Venture indexing resilience', () => {
  it.each(['symbol', 'decimals'] as const)(
    'keeps unrelated valid pools when an untrusted token reverts its %s lookup',
    async (method) => {
      const fixture = createVentureIndexFixture(method)
      const result = await syncVentureIndex(fixture.req, 'venture', fixture.deployment)
      expect(result).toMatchObject({
        pools: expect.arrayContaining([expect.objectContaining({ id: fixture.goodPoolId })]),
      })
      expect(result.pools).toHaveLength(1)
      expect(fixture.req.payload.logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ ventureID: 'venture', err: expect.any(Error) }),
      )
    },
  )

  it('indexes both pools when their token metadata is available', async () => {
    const fixture = createVentureIndexFixture()
    const result = await syncVentureIndex(fixture.req, 'venture', fixture.deployment)
    expect(result.pools).toHaveLength(2)
    expect(result.lastBlock).toBe(100)
    expect(fixture.req.payload.create).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'venture-chain-indexes' }),
    )
  })

  it.each(['daoAddress', 'tokenAddress', 'poolManagerAddress'] as const)(
    'asks for a 0x address instead of contacting the network when %s is a name',
    async (field) => {
      const fixture = createVentureIndexFixture()
      vi.mocked(StaticJsonRpcProvider).mockClear()
      await expect(
        syncVentureIndex(fixture.req, 'venture', {
          ...fixture.deployment,
          [field]: 'venture.example',
        }),
      ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('0x') })
      expect(StaticJsonRpcProvider).not.toHaveBeenCalled()
    },
  )

  it('reads contracts from the configured network only', async () => {
    const fixture = createVentureIndexFixture()
    await syncVentureIndex(fixture.req, 'venture', fixture.deployment)
    expect(fixture.provider.disableCcipRead).toBe(true)
  })

  it('keeps the readable proposals and advances past the ones that cannot be decoded', async () => {
    const unreadableText = encodeProposal(2, '~')
    const fixture = createVentureIndexFixture(undefined, {
      proposals: [
        createProposalEvent(encodeProposal(1, 'Raise the quorum')),
        // The description bytes are not valid UTF-8.
        createProposalEvent({
          ...unreadableText,
          data: unreadableText.data.replace(/7e(0+)$/, 'ff$1'),
        }),
        // The log is shorter than its signature.
        createProposalEvent({ ...encodeProposal(3, 'Short'), data: '0x' }),
        createProposalEvent(encodeProposal(4, 'Lower the fee')),
      ],
    })
    const result = await syncVentureIndex(fixture.req, 'venture', fixture.deployment)
    expect(result.proposals.map((proposal) => proposal.id)).toEqual(['1', '4'])
    expect(result.lastBlock).toBe(100)
    expect(fixture.req.payload.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lastBlock: 100 }) }),
    )
  })

  it('reads a limited number of pools per page and always includes the exchange pool', async () => {
    const pools = Array.from({ length: INDEX_MAX_NEW_POOLS * 3 }, (_, index) => ({
      id: `0x${(index + 1).toString(16).padStart(64, '0')}`,
      currency0: `0x${(index + 1).toString(16).padStart(40, '0')}`,
    }))
    const exchangePool = { id: `0x${'e'.repeat(64)}`, currency0: ZERO_ADDRESS }
    const fixture = createVentureIndexFixture(undefined, {
      exchangePoolId: exchangePool.id,
      pools: [...pools, exchangePool],
    })
    const result = await syncVentureIndex(fixture.req, 'venture', fixture.deployment)
    expect(result.pools).toHaveLength(INDEX_MAX_NEW_POOLS)
    expect(result.pools.map((pool) => pool.id)).toContain(exchangePool.id)
    expect(result.lastBlock).toBe(100)
    // One read per listed token; the venture's own token is shared by every pool.
    expect(fixture.reads.symbols).toBeLessThanOrEqual(INDEX_MAX_NEW_POOLS + 1)
    expect(fixture.reads.highest).toBeLessThanOrEqual(INDEX_TOKEN_BATCH_SIZE)
  })

  it('limits the registered deployments of one venture without blocking saves at the limit', () => {
    const records = Array.from({ length: MAX_CONTRACT_DEPLOYMENTS }, (_, index) => ({
      id: String(index),
      chain: 'ethereum' as const,
      chainId: '1',
      tokenAddress: `0x${index.toString(16).padStart(40, '0')}`,
    }))
    const another = { ...records[0], id: 'another', tokenAddress: `0x${'f'.repeat(40)}` }
    expect(mergeDeploymentRecords(records, records)).toHaveLength(MAX_CONTRACT_DEPLOYMENTS)
    expect(() => mergeDeploymentRecords(records, [another])).toThrow(
      `at most ${MAX_CONTRACT_DEPLOYMENTS}`,
    )
  })

  it('keeps a full index at its size and still adds the exchange pool', async () => {
    const exchangePool = { id: `0x${'e'.repeat(64)}`, currency0: ZERO_ADDRESS }
    const currency = { address: ZERO_ADDRESS, symbol: 'ETH', decimals: 18 }
    const fixture = createVentureIndexFixture(undefined, {
      exchangePoolId: exchangePool.id,
      pools: [{ id: `0x${'d'.repeat(64)}`, currency0: ZERO_ADDRESS }, exchangePool],
      storedPools: Array.from({ length: INDEX_MAX_POOLS }, (_, index) => ({
        id: `0x${index.toString(16).padStart(64, '0')}`,
        key: {
          currency0: ZERO_ADDRESS,
          currency1: ZERO_ADDRESS,
          fee: 3000,
          tickSpacing: 60,
          hooks: ZERO_ADDRESS,
        },
        currency0: currency,
        currency1: currency,
      })),
    })
    const result = await syncVentureIndex(fixture.req, 'venture', fixture.deployment)
    expect(result.pools).toHaveLength(INDEX_MAX_POOLS + 1)
    expect(result.pools.at(-1)?.id).toBe(exchangePool.id)
  })

  it('shortens a very long token symbol', async () => {
    const fixture = createVentureIndexFixture(undefined, { symbol: 'S'.repeat(5000) })
    const result = await syncVentureIndex(fixture.req, 'venture', fixture.deployment)
    expect(result.pools[0].currency1.symbol).toBe('S'.repeat(INDEX_MAX_SYMBOL_LENGTH))
  })

  it('keeps ordinary proposals complete and lists an oversized one with a notice', () => {
    // The longest description that the venture page accepts.
    const [ordinary] = createProposals(1, 'a'.repeat(50_000))
    const [oversized] = createProposals(1, 'b'.repeat(INDEX_MAX_PROPOSAL_BYTES))
    const [kept, shortened] = fitProposals([ordinary, oversized])
    expect(kept).toEqual(ordinary)
    expect(shortened).toMatchObject({ id: oversized.id, proposer: oversized.proposer, calldatas: [] })
    expect(shortened.description.startsWith(INDEX_SHORTENED_PROPOSAL_NOTICE)).toBe(true)
    expect(fitProposals([kept, shortened])).toEqual([kept, shortened])
  })

  it('keeps the newest proposals within the stored size', () => {
    const proposals = createProposals(INDEX_MAX_PROPOSALS + 500, '\u0000'.repeat(5000))
    const fitted = fitProposals(proposals)
    expect(fitted).toHaveLength(INDEX_MAX_PROPOSALS)
    expect(fitted.at(-1)).toEqual(proposals.at(-1))
    expect(Buffer.byteLength(JSON.stringify(fitted))).toBeLessThan(VENTURE_INDEX_CACHE_MAX_BYTES)
    expect(fitProposals(fitted)).toEqual(fitted)
  })

  it('reads a shorter block range when the network cannot answer for the whole page', async () => {
    const fixture = createVentureIndexFixture(undefined, {
      queryProposals: async (fromBlock, toBlock) => {
        if (toBlock - fromBlock > 10) {
          throw new Error('The block range is too large.')
        }
        return [createProposalEvent(encodeProposal(1, 'Raise the quorum'))]
      },
    })
    const result = await syncVentureIndex(fixture.req, 'venture', fixture.deployment)
    expect(result).toMatchObject({ lastBlock: 10, hasMore: true })
    expect(result.proposals).toHaveLength(1)
  })

  it('advances past a single block whose events are too large', async () => {
    const fixture = createVentureIndexFixture(undefined, {
      queryProposals: async () => Promise.reject(new MaxBufferError()),
    })
    const result = await syncVentureIndex(fixture.req, 'venture', fixture.deployment)
    expect(result).toMatchObject({ lastBlock: 1, hasMore: true, proposals: [] })
    expect(result.pools).toHaveLength(2)
  })
})
