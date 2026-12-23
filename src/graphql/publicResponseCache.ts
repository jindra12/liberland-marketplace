import { Kind, parse, type OperationDefinitionNode } from 'graphql'

/**
 * A short-lived cache of anonymous GraphQL list and detail reads.
 *
 * Every anonymous visitor's homepage sends the same handful of queries, and each costs 50–150 ms of CPU on the single
 * Node process, so concurrent visitors queue behind each other. A response is reused only when:
 * - the request carries no credentials (no Authorization, Cookie or cart secret), so it is the same for every reader;
 * - it is one `query` operation whose root fields all read public content (PUBLIC_ROOT_FIELDS), which have no side
 *   effects and depend on nothing but their arguments;
 * - Payload answered 200 without GraphQL errors.
 * Any write to a content collection clears the cache (see plugins/publicGraphQLCache.ts), so the TTL only bounds data
 * that changes without a collection write, such as crypto rates and counters updated directly in the database.
 */

const DEFAULT_TTL_SECONDS = 30
const MAX_ENTRIES = 500
const MAX_BODY_BYTES = 1_000_000
const MAX_QUERY_LENGTH = 100_000

/** Payload's collection reads and the tribe feeds. All are public, read-only and per-argument. */
const PUBLIC_ROOT_FIELDS = new Set([
  '__typename',
  'Categories',
  'Category',
  'Companies',
  'Company',
  'Identities',
  'Identity',
  'Jobs',
  'Job',
  'Media',
  'allMedia',
  'Posts',
  'Post',
  'Products',
  'Product',
  'Startups',
  'Startup',
  'Syndications',
  'Syndication',
  'TribeCompanies',
  'TribeJobs',
  'TribeNetwork',
  'TribePosts',
  'TribeProducts',
  'TribeStartups',
])

/** Headers that make a response specific to its caller. */
const PRIVATE_REQUEST_HEADERS = ['authorization', 'cookie', 'x-cart-secret']

type CachedResponse = { body: string; contentType: string; expiresAt: number }

type CacheState = {
  entries: Map<string, CachedResponse>
  generation: number
  inFlight: Map<string, Promise<CachedResponse | null>>
}

// Next bundles every route separately, so this module can load more than once per process, while Payload (and the
// write hooks that invalidate) is created once by whichever route runs first. The state lives on globalThis so a
// write through the admin or REST API clears the cache the GraphQL route reads.
const STATE_KEY = Symbol.for('nswap.publicGraphQLCache')
const state = ((globalThis as Record<symbol, CacheState | undefined>)[STATE_KEY] ??= {
  entries: new Map(),
  generation: 0,
  inFlight: new Map(),
})

const getTtlMs = () => {
  const configured = Number(process.env.GRAPHQL_PUBLIC_CACHE_SECONDS)
  return (Number.isFinite(configured) && configured >= 0 ? configured : DEFAULT_TTL_SECONDS) * 1000
}

/** Drops every cached response; reads already running are not stored. Called after any content write. */
export const invalidatePublicGraphQLCache = () => {
  state.generation += 1
  state.entries.clear()
  state.inFlight.clear()
}

const isPublicQuery = (query: string, operationName: unknown) => {
  if (query.length > MAX_QUERY_LENGTH) {
    return false
  }
  try {
    const operations = parse(query).definitions.filter(
      (definition): definition is OperationDefinitionNode => definition.kind === Kind.OPERATION_DEFINITION,
    )
    const operation =
      typeof operationName === 'string' && operationName
        ? operations.find((candidate) => candidate.name?.value === operationName)
        : operations.length === 1
          ? operations[0]
          : undefined
    return (
      operation?.operation === 'query' &&
      operation.selectionSet.selections.every(
        (selection) => selection.kind === Kind.FIELD && PUBLIC_ROOT_FIELDS.has(selection.name.value),
      )
    )
  } catch {
    return false
  }
}

/** The cache key for a request, or null when its response must not be shared. */
const getPublicCacheKey = async (request: Request): Promise<string | null> => {
  if (PRIVATE_REQUEST_HEADERS.some((header) => request.headers.has(header))) {
    return null
  }
  if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    return null
  }
  try {
    const body = (await request.clone().json()) as { operationName?: unknown; query?: unknown; variables?: unknown }
    if (typeof body.query !== 'string' || !isPublicQuery(body.query, body.operationName)) {
      return null
    }
    return JSON.stringify([body.query, body.operationName ?? null, body.variables ?? null])
  } catch {
    return null
  }
}

const toResponse = (cached: CachedResponse, status: 'HIT' | 'MISS') =>
  new Response(cached.body, {
    headers: { 'Content-Type': cached.contentType, 'X-Public-Cache': status },
    status: 200,
  })

/** Reads the response once to decide whether to keep it; returns null when it must not be cached. */
const toCacheable = async (response: Response, ttlMs: number): Promise<CachedResponse | null> => {
  if (response.status !== 200 || response.headers.has('set-cookie')) {
    return null
  }
  const body = await response.text()
  if (body.length > MAX_BODY_BYTES) {
    return null
  }
  try {
    const parsed = JSON.parse(body) as { errors?: unknown[] }
    if (parsed.errors?.length) {
      return null
    }
  } catch {
    return null
  }
  return {
    body,
    contentType: response.headers.get('content-type') || 'application/json',
    expiresAt: Date.now() + ttlMs,
  }
}

const remember = (key: string, cached: CachedResponse) => {
  state.entries.delete(key)
  if (state.entries.size >= MAX_ENTRIES) {
    // Maps keep insertion order, so the first key is the least recently stored.
    state.entries.delete(state.entries.keys().next().value!)
  }
  state.entries.set(key, cached)
}

/**
 * Answers a public read from the cache, or runs `handle` and caches its answer. Concurrent identical reads share one
 * run. Anything else goes straight to `handle`.
 */
export const withPublicGraphQLCache = async (
  request: Request,
  handle: (request: Request) => Promise<Response>,
): Promise<Response> => {
  const ttlMs = getTtlMs()
  const key = ttlMs > 0 ? await getPublicCacheKey(request) : null
  if (!key) {
    return handle(request)
  }

  const cached = state.entries.get(key)
  if (cached && cached.expiresAt > Date.now()) {
    return toResponse(cached, 'HIT')
  }

  const pending = state.inFlight.get(key)
  if (pending) {
    const shared = await pending
    if (shared) {
      return toResponse(shared, 'HIT')
    }
  }

  const startedAt = state.generation
  let resolveRun: (value: CachedResponse | null) => void = () => {}
  const run = new Promise<CachedResponse | null>((resolve) => {
    resolveRun = resolve
  })
  state.inFlight.set(key, run)
  try {
    const response = await handle(request)
    const cacheable = await toCacheable(response.clone(), ttlMs).catch(() => null)
    resolveRun(cacheable)
    // A write during the read may have changed the answer, so it is only stored if none happened.
    if (cacheable && startedAt === state.generation) {
      remember(key, cacheable)
      response.headers.set('X-Public-Cache', 'MISS')
    }
    return response
  } catch (error) {
    resolveRun(null)
    throw error
  } finally {
    if (state.inFlight.get(key) === run) {
      state.inFlight.delete(key)
    }
  }
}
