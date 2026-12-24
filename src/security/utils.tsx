import { createHash } from 'node:crypto'
import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible'
import { guardedFetch } from 'guarded-fetch'
import { getStreamAsArrayBuffer } from 'get-stream'
import { getServerSideURL, getFrontendURL } from '@/utilities/getURL'
import type { AfterErrorHook, AuthStrategy } from 'payload'
import ipaddr from 'ipaddr.js'

import {
  CLIENT_RAG_SEARCHES_PER_HOUR,
  CLIENT_REQUESTS_PER_MINUTE,
  GLOBAL_RAG_SEARCHES_PER_HOUR,
  GLOBAL_REQUESTS_PER_MINUTE,
  NETWORK_RAG_SEARCHES_PER_HOUR,
  NETWORK_REQUESTS_PER_MINUTE,
  PUBLIC_FETCH_TIMEOUT_MS,
  PUBLIC_FETCH_MAX_BYTES,
  RESERVED_NETWORK_RAG_SEARCHES_PER_HOUR,
  RESERVED_NETWORK_REQUESTS_PER_MINUTE,
  RESERVED_RAG_SEARCHES_PER_HOUR,
  RESERVED_REQUESTS_PER_MINUTE,
  UNIDENTIFIED_CLIENT_KEY,
} from './constants'
import type { BackendFeature, SharedBudget } from './types'

export const getTrustedBrowserOrigins = (): string[] => [
  ...new Set(
    [
      getServerSideURL(),
      getFrontendURL(),
      ...(process.env.OIDC_REDIRECT_URLS || '').split(',').filter(Boolean),
    ].map((url) => new URL(url).origin),
  ),
]

/**
 * Payload's `debug` adds server stack traces to REST and GraphQL error responses. Production runs with
 * PAYLOAD_DEBUG for its logging and error messages, so the stack is removed before the response leaves.
 */
export const stripErrorStackInProduction: AfterErrorHook = (args) => {
  if (process.env.NODE_ENV !== 'production') {
    return
  }
  if (args.graphqlResult) {
    return {
      graphqlResult: {
        ...args.graphqlResult,
        extensions: { ...args.graphqlResult.extensions, stack: undefined },
      },
    }
  }
  if (args.result) {
    return { response: { ...args.result, stack: undefined } }
  }
}

/** Better Auth's custom Payload strategy does not run Payload's JWT cookie CSRF check. */
export const guardCookieAuthStrategy = (strategy: AuthStrategy): AuthStrategy => ({
  ...strategy,
  authenticate: async (args) => {
    if (args.headers.has('cookie')) {
      const origin = args.headers.get('origin')
      const trusted = origin
        ? getTrustedBrowserOrigins().includes(origin)
        : ['same-origin', 'same-site', 'none'].includes(args.headers.get('sec-fetch-site') || '')
      if (!trusted) {
        return { user: null }
      }
    }
    return strategy.authenticate(args)
  },
})

/** Pin DNS at connect time and keep one abort deadline through the complete bounded body read. */
export const fetchPublicResource = async (
  url: string | URL,
  maximumBytes = PUBLIC_FETCH_MAX_BYTES,
) => {
  const signal = AbortSignal.timeout(PUBLIC_FETCH_TIMEOUT_MS)
  const response = await guardedFetch(url, {
    timeoutMs: PUBLIC_FETCH_TIMEOUT_MS,
    signal,
    opaqueErrors: true,
    fetch,
  })
  const bytes = response.body
    ? await getStreamAsArrayBuffer(
        response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>(), { signal }),
        { maxBuffer: maximumBytes },
      )
    : new ArrayBuffer(0)
  return { response, bytes }
}

const requests = new RateLimiterMemory({ points: CLIENT_REQUESTS_PER_MINUTE, duration: 60 })
const networkRequests = new RateLimiterMemory({ points: NETWORK_REQUESTS_PER_MINUTE, duration: 60 })
const globalRequests: SharedBudget = {
  shared: new RateLimiterMemory({ points: GLOBAL_REQUESTS_PER_MINUTE, duration: 60 }),
  reserved: new RateLimiterMemory({ points: RESERVED_REQUESTS_PER_MINUTE, duration: 60 }),
  reservedPerNetwork: new RateLimiterMemory({
    points: RESERVED_NETWORK_REQUESTS_PER_MINUTE,
    duration: 60,
  }),
}
const searches = new RateLimiterMemory({ points: CLIENT_RAG_SEARCHES_PER_HOUR, duration: 3600 })
const networkSearches = new RateLimiterMemory({
  points: NETWORK_RAG_SEARCHES_PER_HOUR,
  duration: 3600,
})
const globalSearches: SharedBudget = {
  shared: new RateLimiterMemory({
    points: GLOBAL_RAG_SEARCHES_PER_HOUR - RESERVED_RAG_SEARCHES_PER_HOUR,
    duration: 3600,
  }),
  reserved: new RateLimiterMemory({ points: RESERVED_RAG_SEARCHES_PER_HOUR, duration: 3600 }),
  reservedPerNetwork: new RateLimiterMemory({
    points: RESERVED_NETWORK_RAG_SEARCHES_PER_HOUR,
    duration: 3600,
  }),
}

const hashClientAddress = (headers: Headers, ipv6PrefixBytes: number): string => {
  // nginx overwrites X-Real-IP; the Node server must remain behind trusted ingress.
  const header = process.env.VERCEL === '1' ? 'x-vercel-forwarded-for' : 'x-real-ip'
  const address = headers.get(header) || ''
  if (!ipaddr.isValid(address)) {
    return UNIDENTIFIED_CLIENT_KEY
  }
  const parsed = ipaddr.process(address)
  const key =
    parsed.kind() === 'ipv6'
      ? parsed.toByteArray().slice(0, ipv6PrefixBytes).join('.')
      : parsed.toString()
  return createHash('sha256').update(key).digest('hex')
}

/** One IPv4 address or IPv6 /64: usually one household or server. */
export const getClientKey = (headers: Headers): string => hashClientAddress(headers, 8)

/** One IPv4 address or IPv6 /48: the most one customer of a provider usually gets. */
export const getNetworkKey = (headers: Headers): string => hashClientAddress(headers, 6)

export const rateLimitResponse = (limit: RateLimiterRes): Response => {
  const retryAfter = Math.max(1, Math.ceil(limit.msBeforeNext / 1000))
  return Response.json(
    { error: 'Backend request or AI search quota reached. Please retry later.', retryAfter },
    { status: 429, headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' } },
  )
}

/** Take from a shared budget or, once busy callers have used it up, from the caller's part of the reserve. */
const consumeSharedBudget = async (
  budget: SharedBudget,
  key: string,
  networkKey: string,
  points = 1,
): Promise<void> => {
  try {
    await budget.shared.consume(key, points)
  } catch (error) {
    if (!(error instanceof RateLimiterRes)) {
      throw error
    }
    await budget.reservedPerNetwork.consume(`${key}:${networkKey}`, points)
    await budget.reserved.consume(key, points)
  }
}

export const limitBackendRequest = async (
  request: Pick<Request, 'headers'>,
  feature: BackendFeature = 'general',
  points = 1,
): Promise<Response | null> => {
  try {
    await requests.consume(getClientKey(request.headers), points)
    const networkKey = getNetworkKey(request.headers)
    await networkRequests.consume(networkKey, points)
    await consumeSharedBudget(globalRequests, feature, networkKey, points)
    return null
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      return rateLimitResponse(error)
    }
    throw error
  }
}

export const consumeRagQuota = async (
  headers: Headers,
  authenticatedUser?: string,
): Promise<void> => {
  const key = authenticatedUser ? `user:${authenticatedUser}` : `client:${getClientKey(headers)}`
  const networkKey = getNetworkKey(headers)
  await searches.consume(key)
  await networkSearches.consume(networkKey)
  await consumeSharedBudget(globalSearches, 'ai-search', networkKey)
}
