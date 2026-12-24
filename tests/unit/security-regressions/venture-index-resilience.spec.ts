import { describe, expect, it, vi } from 'vitest'
import { StaticJsonRpcProvider } from '@ethersproject/providers'
import { syncVentureIndex } from '@/venture/indexUtils'
import { createVentureIndexFixture } from './venture-index/utils'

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
})
