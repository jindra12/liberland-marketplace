import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CollectionConfig, Config } from 'payload'

import { invalidatePublicGraphQLCache, withPublicGraphQLCache } from '@/graphql/publicResponseCache'
import { publicGraphQLCachePlugin } from '@/plugins/publicGraphQLCache'

const JOBS_QUERY = 'query ListJobs { Jobs(limit: 3) { docs { id } } }'

const graphQLRequest = (body: object, headers: Record<string, string> = {}) =>
  new Request('http://backend.test/api/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })

const payloadAnswer = (data: object = { Jobs: { docs: [{ id: 'job' }] } }) =>
  vi.fn(async () => Response.json({ data }))

describe('Public GraphQL response cache', () => {
  afterEach(() => {
    invalidatePublicGraphQLCache()
    vi.unstubAllEnvs()
  })

  it('answers a repeated anonymous public read without running it again', async () => {
    const handle = payloadAnswer()
    const first = await withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), handle)
    const second = await withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), handle)
    expect(handle).toHaveBeenCalledTimes(1)
    expect(first.headers.get('x-public-cache')).toBe('MISS')
    expect(second.headers.get('x-public-cache')).toBe('HIT')
    expect(await second.json()).toEqual(await first.json())
  })

  it('shares one run between concurrent identical reads', async () => {
    const handle = payloadAnswer()
    await Promise.all(
      Array.from({ length: 5 }, () => withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), handle)),
    )
    expect(handle).toHaveBeenCalledTimes(1)
  })

  it('keys reads by their variables', async () => {
    const handle = payloadAnswer()
    const query = 'query ListJobs($page: Int) { Jobs(page: $page) { docs { id } } }'
    await withPublicGraphQLCache(graphQLRequest({ query, variables: { page: 1 } }), handle)
    await withPublicGraphQLCache(graphQLRequest({ query, variables: { page: 2 } }), handle)
    expect(handle).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['a bearer token', { query: JOBS_QUERY }, { authorization: 'Bearer token' }],
    ['a cookie', { query: JOBS_QUERY }, { cookie: 'payload-token=secret' }],
    ['a cart secret', { query: JOBS_QUERY }, { 'x-cart-secret': 'secret' }],
    ['a mutation', { query: 'mutation Like { likeEntity(id: "a") { success } }' }, {}],
    ['a private root field', { query: 'query Me { meUser { user { id } } }' }, {}],
    ['a public field next to a private one', { query: 'query Mixed { Jobs { docs { id } } Carts { docs { id } } }' }, {}],
    ['an unparsable query', { query: 'query {' }, {}],
  ])('never shares a read with %s', async (_label, body, headers) => {
    const handle = payloadAnswer()
    await withPublicGraphQLCache(graphQLRequest(body, headers), handle)
    await withPublicGraphQLCache(graphQLRequest(body, headers), handle)
    expect(handle).toHaveBeenCalledTimes(2)
  })

  it('does not keep answers with GraphQL errors', async () => {
    const handle = vi.fn(async () => Response.json({ data: null, errors: [{ message: 'Backend request limit reached.' }] }))
    await withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), handle)
    await withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), handle)
    expect(handle).toHaveBeenCalledTimes(2)
  })

  it('reads again after a content write and can be turned off', async () => {
    const handle = payloadAnswer()
    await withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), handle)
    invalidatePublicGraphQLCache()
    await withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), handle)
    expect(handle).toHaveBeenCalledTimes(2)

    vi.stubEnv('GRAPHQL_PUBLIC_CACHE_SECONDS', '0')
    await withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), handle)
    expect(handle).toHaveBeenCalledTimes(3)
  })

  it('does not store a read that a write overtook', async () => {
    let finishRead: () => void = () => {}
    const handle = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finishRead = () => resolve(Response.json({ data: { Jobs: { docs: [] } } }))
        }),
    )
    const pending = withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), handle)
    await vi.waitFor(() => expect(handle).toHaveBeenCalledTimes(1))
    invalidatePublicGraphQLCache()
    finishRead()
    await pending
    const fresh = payloadAnswer()
    await withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), fresh)
    expect(fresh).toHaveBeenCalledTimes(1)
  })

  it('clears the cache on writes to content collections but not on carts or sessions', async () => {
    const collections = ['jobs', 'carts', 'sessions'].map((slug) => ({ slug, fields: [] }) as CollectionConfig)
    const config = (await publicGraphQLCachePlugin({ collections } as Config)) as Config
    const hooksOf = (slug: string) => config.collections!.find((collection) => collection.slug === slug)!.hooks
    expect(hooksOf('jobs')?.afterChange).toHaveLength(1)
    expect(hooksOf('jobs')?.afterDelete).toHaveLength(1)
    expect(hooksOf('carts')?.afterChange).toBeUndefined()
    expect(hooksOf('sessions')?.afterChange).toBeUndefined()

    const handle = payloadAnswer()
    await withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), handle)
    await hooksOf('jobs')!.afterChange![0]!({ doc: { id: 'job' } } as never)
    await withPublicGraphQLCache(graphQLRequest({ query: JOBS_QUERY }), handle)
    expect(handle).toHaveBeenCalledTimes(2)
  })
})
