import * as graphQL from 'graphql'
import { ObjectId, type Collection } from 'mongodb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import type { PayloadRequest } from 'payload'

import { analyticsGraphQLMutations } from '@/graphql/analytics'
import { ANALYTICS_RETENTION_MS } from '@/utilities/analytics/constants'
import { getAnalyticsCollection, type AnalyticsEventDocument } from '@/utilities/analytics/database'

vi.mock('@/utilities/analytics/constants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utilities/analytics/constants')>()),
  ANALYTICS_POINTS_PER_HOUR: 10,
}))
vi.mock('@/utilities/analytics/database', () => ({
  ensureAnalyticsSchema: vi.fn(),
  getAnalyticsCollection: vi.fn(),
}))

const { trackAnalyticsEvent } = analyticsGraphQLMutations(
  graphQL,
  mockDeep(),
) as graphQL.GraphQLFieldConfigMap<null, { req: PayloadRequest }>

describe('analytics storage budget', () => {
  const collection = mockDeep<Collection<AnalyticsEventDocument>>()

  beforeEach(() => {
    collection.insertOne.mockReset()
    collection.insertOne.mockResolvedValue({ acknowledged: true, insertedId: new ObjectId() })
    collection.findOne.mockResolvedValue(null)
    vi.mocked(getAnalyticsCollection).mockResolvedValue(collection)
  })

  const track = (address: string, input: object = { type: 'pageview', route: '/companies' }) => {
    const req = mockDeep<PayloadRequest>()
    req.user = null
    Object.assign(req, { headers: new Headers({ 'x-real-ip': address }) })
    return trackAnalyticsEvent.resolve?.(null, { input }, { req }, mockDeep())
  }

  it('stores events up to the caller’s quota, then answers 429 with a retry delay', async () => {
    await Promise.all(Array.from({ length: 10 }, () => track('203.0.113.1')))
    await expect(track('203.0.113.1')).rejects.toMatchObject({
      status: 429,
      data: { retryAfter: expect.any(Number) },
    })
    await expect(track('203.0.113.2')).resolves.toMatchObject({ success: true })
    expect(collection.insertOne).toHaveBeenCalledTimes(11)
  })

  it('counts a large event as several small ones', async () => {
    const large = { type: 'runtime.error', metadata: { stack: 'x'.repeat(12_000) } }
    await track('203.0.113.3', large)
    await expect(track('203.0.113.3', large)).rejects.toMatchObject({ status: 429 })
  })

  it('gives every stored event a deletion date', async () => {
    await track('203.0.113.4')
    const [event] = collection.insertOne.mock.calls[0]
    expect(event.expires_at?.getTime()).toBe(event.timestamp + ANALYTICS_RETENTION_MS)
  })
})
