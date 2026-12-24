import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import type { Payload } from 'payload'
import {
  __resetCryptoRateCacheForTests,
  buildOrderCryptoPricesFromCache,
  refreshCryptoRateCache,
} from '@/crypto/rates/cache'
import { ORDER_RATE_REFRESH_COOLDOWN_MS } from '@/crypto/rates/constants'

const { fetchRate } = vi.hoisted(() => ({
  fetchRate: vi.fn(async () => {
    throw new Error('RPC unavailable')
  }),
}))
vi.mock('@/crypto/rates/ethereum', () => ({ getEthereumPoolRate: fetchRate }))
vi.mock('@/crypto/rates/solana', () => ({ getSolanaPoolRate: fetchRate }))
vi.mock('@/crypto/rates/tron', () => ({ getTronPoolRate: fetchRate }))

const CHAINS = 3
const now = new Date('2026-11-06T12:00:00Z').getTime()

describe('Rate refreshes requested by orders', () => {
  const payload = mockDeep<Payload>()
  const order = () =>
    buildOrderCryptoPricesFromCache({ payload, chains: ['ethereum'], orderAmount: 40 })

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    fetchRate.mockClear()
    payload.kv.get.mockResolvedValue({ cachedAtISO: new Date(now).toISOString(), rates: {} })
    await __resetCryptoRateCacheForTests()
  })
  afterEach(() => vi.useRealTimers())

  it('answers from the last refresh for a while when a rate is unavailable', async () => {
    await Promise.all([1, 2, 3].map(() => expect(order()).rejects.toMatchObject({ status: 503 })))
    expect(fetchRate).toHaveBeenCalledTimes(CHAINS)
    await expect(order()).rejects.toMatchObject({ status: 503 })
    expect(fetchRate).toHaveBeenCalledTimes(CHAINS)
    vi.setSystemTime(now + ORDER_RATE_REFRESH_COOLDOWN_MS)
    await expect(order()).rejects.toMatchObject({ status: 503 })
    expect(fetchRate).toHaveBeenCalledTimes(CHAINS * 2)
  })

  it('leaves the scheduled refresh alone and uses its rate at once', async () => {
    await expect(order()).rejects.toMatchObject({ status: 503 })
    await refreshCryptoRateCache({ payload })
    expect(fetchRate).toHaveBeenCalledTimes(CHAINS * 2)
    payload.kv.get.mockResolvedValue({
      cachedAtISO: new Date(now).toISOString(),
      rates: {
        ethereum: {
          chain: 'ethereum',
          fetchedAt: now,
          nativePerStable: 0.001,
          stablePerNative: 1000,
        },
      },
    })
    await expect(order()).resolves.toMatchObject([{ chain: 'ethereum' }])
    expect(fetchRate).toHaveBeenCalledTimes(CHAINS * 2)
  })
})
