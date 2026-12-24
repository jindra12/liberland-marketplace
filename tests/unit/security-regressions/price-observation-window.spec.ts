import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChainPoolRate } from '@/crypto/types'
import { observePoolRate } from '@/crypto/rates/utils'

const MINUTE = 60 * 1000
const start = Date.UTC(2026, 10, 6, 12)
/** The refresh job sleeps five minutes after each request, so samples are slightly further apart. */
const INTERVAL = 5 * MINUTE + 2000

const createRate = (stablePerNative: number, fetchedAt: number): ChainPoolRate => ({
  chain: 'ethereum',
  fetchedAt,
  nativePerStable: 1 / stablePerNative,
  nativeSymbol: 'ETH',
  poolAddress: 'pool',
  sourceId: 'config',
  stablePerNative,
  stableSymbol: 'USDC',
})

/** Records every sample at the moment it was taken and collects the rate available after each one. */
const observe = (samples: ChainPoolRate[]) =>
  samples.reduce<{ observations: ChainPoolRate[]; rates: Array<number | null> }>(
    (state, sample) => {
      vi.setSystemTime(sample.fetchedAt)
      const outcome = observePoolRate(sample, state.observations)
      return {
        observations: outcome.observations,
        rates: [...state.rates, outcome.rate && Math.round(outcome.rate.stablePerNative)],
      }
    },
    { observations: [], rates: [] },
  )

const schedule = (prices: number[]) =>
  prices.map((price, index) => createRate(price, start + index * INTERVAL))

const repeat = (price: number, count: number) => Array.from({ length: count }, () => price)

describe('Price observation window', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
  })
  afterEach(() => vi.useRealTimers())

  it('does not establish a price that only some samples of the window show', () => {
    const scheduled = schedule([...repeat(1000, 8), ...repeat(3000, 2)])
    const from = scheduled[scheduled.length - 1].fetchedAt
    const mixed = Array.from({ length: 8 }).flatMap((_, index) => [
      createRate(1000, from + (index + 1) * INTERVAL),
      createRate(3000, from + (index + 1) * INTERVAL + MINUTE),
    ])
    const { rates } = observe([...scheduled, ...mixed])
    expect(rates.slice(0, 8)).toContain(1000)
    expect(rates.slice(8).every((rate) => rate === null)).toBe(true)
  })

  it('adopts a new price once every sample of a full window agrees on it', () => {
    const { rates } = observe(schedule([...repeat(1000, 8), ...repeat(700, 9)]))
    expect(rates.at(-1)).toBe(700)
    expect(rates.slice(8, 14).every((rate) => rate === null)).toBe(true)
  })

  it('keeps an established price through one deviating sample', () => {
    const established = schedule(repeat(1000, 8))
    const from = established[established.length - 1].fetchedAt
    const { rates } = observe([
      ...established,
      createRate(3000, from + 4 * MINUTE),
      createRate(1000, from + 8 * MINUTE),
    ])
    expect(rates.slice(-3)).toEqual([1000, null, 1000])
  })
})
