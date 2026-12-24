import { ObjectId, type Collection } from 'mongodb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import type { PayloadRequest } from 'payload'

import { getAnalyticsCollection, type AnalyticsEventDocument } from '@/utilities/analytics/database'
import { analyticsTrackInputSchema, trackAnalyticsRequest } from '@/utilities/analytics/tracking'

vi.mock('@/utilities/analytics/database', () => ({
  ensureAnalyticsSchema: vi.fn(),
  getAnalyticsCollection: vi.fn(),
}))

describe('search event networks', () => {
  const collection = mockDeep<Collection<AnalyticsEventDocument>>()

  beforeEach(() => {
    collection.insertOne.mockReset()
    collection.insertOne.mockResolvedValue({ acknowledged: true, insertedId: new ObjectId() })
    collection.findOne.mockResolvedValue(null)
    vi.mocked(getAnalyticsCollection).mockResolvedValue(collection)
  })

  const track = async (address: string, distinctId: string, type = 'search') => {
    const req = mockDeep<PayloadRequest>()
    req.user = null
    Object.assign(req, { headers: new Headers({ 'x-real-ip': address }) })
    req.payload.secret = 'disposable-security-test-payload-secret'
    const metadata = { query: 'coffee', requestNetwork: distinctId, resultCount: 1, source: 'web' }
    const input = analyticsTrackInputSchema.parse({ type, distinctId, metadata })
    await trackAnalyticsRequest({ input, req })
    return collection.insertOne.mock.calls.at(-1)?.[0].metadata?.requestNetwork
  }

  it('come from the request’s address, whatever the event says, and do not show that address', async () => {
    const first = await track('203.0.113.1', 'visitor-1')

    expect(first).toMatch(/^[0-9a-f]{16}$/)
    expect(await track('203.0.113.1', 'visitor-2')).toBe(first)
    expect(await track('203.0.113.2', 'visitor-1')).not.toBe(first)
    expect(JSON.stringify(collection.insertOne.mock.calls)).not.toContain('203.0.113')
  })

  it('are left off other events', async () => {
    expect(await track('203.0.113.1', 'visitor-1', 'pageview')).toBeUndefined()
  })
})
