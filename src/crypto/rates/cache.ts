import BigNumber from 'bignumber.js'
import { APIError, type Payload } from 'payload'
import type { ChainPoolRate, OrderCryptoPrice, SupportedChain } from '../types'
import { quantizeNativeAmount } from '../nativeAmount'
import { withTimeout } from '../timeout'
import { CRYPTO_RATE_CACHE_KEY, ORDER_RATE_REFRESH_COOLDOWN_MS } from './constants'
import type { CryptoRatesCacheValue } from './types'
import { isFreshPoolRate, observePoolRate } from './utils'

const DEFAULT_RATE_FETCH_TIMEOUT_MS = 60_000
const DEFAULT_CACHE_MAX_AGE_MS = 15 * 60 * 1000

let inFlightRefresh: Promise<void> | null = null
let nextOrderRefreshAt = 0

const unique = <T>(values: T[]): T[] => [...new Set(values)]
const toDecimalString = (value: BigNumber.Value): string => new BigNumber(value).toFixed()

const parseRateFetchTimeoutMs = (): number => {
  const raw = process.env.CRYPTO_RATE_FETCH_TIMEOUT_MS
  if (!raw) {
    return DEFAULT_RATE_FETCH_TIMEOUT_MS
  }

  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_RATE_FETCH_TIMEOUT_MS
  }

  return parsed
}

const parseCacheMaxAgeMs = (): number => {
  const raw = process.env.CRYPTO_RATE_CACHE_MAX_AGE_MS
  if (!raw) {
    return DEFAULT_CACHE_MAX_AGE_MS
  }

  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_CACHE_MAX_AGE_MS
  }

  return parsed
}

const getRateByChain = async (chain: SupportedChain): Promise<ChainPoolRate> => {
  if (chain === 'ethereum') {
    const { getEthereumPoolRate } = await import('./ethereum')
    return getEthereumPoolRate()
  }

  if (chain === 'solana') {
    const { getSolanaPoolRate } = await import('./solana')
    return getSolanaPoolRate()
  }

  const { getTronPoolRate } = await import('./tron')
  return getTronPoolRate()
}

const readCacheValue = async ({
  payload,
}: {
  payload: Pick<Payload, 'kv'>
}): Promise<CryptoRatesCacheValue | null> => {
  const value = await payload.kv.get<CryptoRatesCacheValue>(CRYPTO_RATE_CACHE_KEY)
  if (!value || typeof value !== 'object') {
    return null
  }

  if (!value.cachedAtISO || !value.rates) {
    return null
  }

  return value
}

export const getCryptoRateCacheSnapshot = async ({
  payload,
}: {
  payload: Pick<Payload, 'kv'>
}): Promise<CryptoRatesCacheValue | null> => {
  return readCacheValue({ payload })
}

const toRateSnapshot = (orderAmount: number | null, rate: ChainPoolRate): OrderCryptoPrice => {
  const expectedNativeAmount =
    typeof orderAmount === 'number' && Number.isFinite(orderAmount) && orderAmount > 0
      ? quantizeNativeAmount(rate.chain, new BigNumber(orderAmount).times(rate.nativePerStable))
      : undefined

  return {
    chain: rate.chain,
    stablePerNative: rate.stablePerNative,
    nativePerStable: toDecimalString(rate.nativePerStable),
    expectedNativeAmount,
    fetchedAt: new Date(rate.fetchedAt).toISOString(),
  }
}

export const refreshCryptoRateCache = async ({
  payload,
}: {
  payload: Pick<Payload, 'kv' | 'logger'>
}): Promise<void> => {
  if (inFlightRefresh) {
    return inFlightRefresh
  }

  inFlightRefresh = (async () => {
    const timeoutMs = parseRateFetchTimeoutMs()
    const existing = await readCacheValue({ payload })
    const mergedRates: Partial<Record<SupportedChain, ChainPoolRate>> = {
      ...(existing?.rates ?? {}),
    }
    const observations = { ...(existing?.observations ?? {}) }
    const record = (rate: ChainPoolRate) => {
      const observation = observePoolRate(rate, observations[rate.chain] || [])
      observations[rate.chain] = observation.observations
      if (observation.rate) {
        mergedRates[rate.chain] = observation.rate
      } else {
        delete mergedRates[rate.chain]
      }
    }

    const [ethereum, solana, tron] = await Promise.allSettled([
      withTimeout({
        promise: getRateByChain('ethereum'),
        timeoutMs,
        timeoutMessage: `Timed out fetching ethereum rate after ${timeoutMs}ms.`,
      }),
      withTimeout({
        promise: getRateByChain('solana'),
        timeoutMs,
        timeoutMessage: `Timed out fetching solana rate after ${timeoutMs}ms.`,
      }),
      withTimeout({
        promise: getRateByChain('tron'),
        timeoutMs,
        timeoutMessage: `Timed out fetching tron rate after ${timeoutMs}ms.`,
      }),
    ])

    if (ethereum.status === 'fulfilled') {
      record(ethereum.value)
    } else {
      payload.logger.error(
        `[crypto-rate-cache] Failed refreshing ethereum rate: ${String(ethereum.reason)}`,
      )
    }

    if (solana.status === 'fulfilled') {
      record(solana.value)
    } else {
      payload.logger.error(
        `[crypto-rate-cache] Failed refreshing solana rate: ${String(solana.reason)}`,
      )
    }

    if (tron.status === 'fulfilled') {
      record(tron.value)
    } else {
      payload.logger.error(
        `[crypto-rate-cache] Failed refreshing tron rate: ${String(tron.reason)}`,
      )
    }

    await payload.kv.set(CRYPTO_RATE_CACHE_KEY, {
      cachedAtISO: new Date().toISOString(),
      rates: mergedRates,
      observations,
    } satisfies CryptoRatesCacheValue)
  })()

  try {
    await inFlightRefresh
  } finally {
    inFlightRefresh = null
  }
}

export const buildOrderCryptoPricesFromCache = async ({
  chains,
  orderAmount,
  payload,
}: {
  chains: SupportedChain[]
  orderAmount: number | null
  payload: Pick<Payload, 'kv' | 'logger'>
}): Promise<OrderCryptoPrice[]> => {
  const effectiveChains = unique(chains)
  const maxAgeMs = parseCacheMaxAgeMs()
  let cacheValue = await readCacheValue({ payload })
  const unavailableChains = (value: CryptoRatesCacheValue | null) =>
    effectiveChains.filter((chain) => {
      const rate = value?.rates[chain]
      return !rate || !isFreshPoolRate(rate, maxAgeMs)
    })
  let missingChains = unavailableChains(cacheValue)
  const cachedAt = cacheValue ? new Date(cacheValue.cachedAtISO).getTime() : Number.NaN
  const cacheIsStale = !Number.isFinite(cachedAt) || Date.now() - cachedAt > maxAgeMs

  // The stored rates are read first, so a rate the cron job adds is used at once despite the cooldown.
  if (
    (!cacheValue || cacheIsStale || missingChains.length > 0) &&
    (inFlightRefresh || Date.now() >= nextOrderRefreshAt)
  ) {
    await refreshCryptoRateCache({ payload })
    cacheValue = await readCacheValue({ payload })
    missingChains = unavailableChains(cacheValue)
    nextOrderRefreshAt =
      !cacheValue || missingChains.length > 0 ? Date.now() + ORDER_RATE_REFRESH_COOLDOWN_MS : 0
  }

  // Public 503s so checkout explains why it is unavailable instead of a masked 500.
  if (!cacheValue) {
    throw new APIError('Crypto rate cache is empty. Please retry in a few seconds.', 503, null, true)
  }

  if (missingChains.length > 0) {
    throw new APIError(
      `Fresh verified crypto rates unavailable for ${missingChains.join(', ')}. New pools require a 30-minute observation window; check the crypto-rate refresh logs.`,
      503,
      null,
      true,
    )
  }

  return effectiveChains.map((chain) => toRateSnapshot(orderAmount, cacheValue.rates[chain]!))
}

export const __resetCryptoRateCacheForTests = async ({
  payload,
}: {
  payload?: Pick<Payload, 'kv'>
} = {}): Promise<void> => {
  inFlightRefresh = null
  nextOrderRefreshAt = 0

  if (payload) {
    await payload.kv.delete(CRYPTO_RATE_CACHE_KEY)
  }
}
