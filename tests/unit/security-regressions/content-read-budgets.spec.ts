import { describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import { getDataLoader, type CollectionAfterReadHook, type PayloadRequest, type PaginatedDocs } from 'payload'
import type { User } from '@/payload-types'
import { populateAuthors } from '@/collections/Posts/hooks/populateAuthors'
import { populateProductCryptoPrices } from '@/hooks/populateProductCryptoPrices'
import {
  buildNotificationSubscriptionDocumentID,
  clearCachedSubscribedNotificationIDs,
  isCurrentUserSubscribedToTarget,
} from '@/newsletter/notificationSubscriptions'

const signedInRequest = () => {
  const req = mockDeep<PayloadRequest>()
  Object.assign(req, { payloadDataLoader: getDataLoader(req), context: {} })
  req.user = mock<User & { collection: 'users' }>({
    id: 'reader',
    email: 'Reader@Example.test',
    collection: 'users',
  })
  return req
}

const subscriptionDocs = (ids: string[]) =>
  ({ docs: ids.map((id) => ({ id })), hasNextPage: false, hasPrevPage: false, limit: 0, page: 1,
    pagingCounter: 1, totalDocs: ids.length, totalPages: 1 }) as unknown as PaginatedDocs<User>

describe('Request-scoped content read budgets', () => {
  it('reuses one author lookup across a page of posts with the same author', async () => {
    const req = mockDeep<PayloadRequest>()
    Object.assign(req, { payloadDataLoader: getDataLoader(req) })
    req.payload.find.mockResolvedValue(mock<PaginatedDocs<User>>({ docs: [mock<User>({ id: 'author', name: 'Shared author' })] }))
    await Array.from({ length: 10 }, (_, index) => index).reduce(async (previous, index) => {
      await previous
      await populateAuthors(
        Object.assign(mock<Parameters<CollectionAfterReadHook>[0]>(), {
          req,
          doc: { id: `post-${index}`, authors: ['author'] },
        }),
      )
    }, Promise.resolve())
    expect(req.payload.find).toHaveBeenCalledTimes(1)
  })

  it('does not repeatedly throw database misses for the same subscription in one request', async () => {
    const req = mockDeep<PayloadRequest>()
    Object.assign(req, { payloadDataLoader: getDataLoader(req) })
    req.user = mock<User & { collection: 'users' }>({
      id: 'reader',
      email: 'reader@example.test',
      collection: 'users',
    })
    req.payload.find.mockResolvedValue({ docs: [], hasNextPage: false, hasPrevPage: false,
      limit: 1, page: 1, pagingCounter: 1, totalDocs: 0, totalPages: 1 })
    await Array.from({ length: 10 }, (_, index) => index).reduce(async (previous) => {
      await previous
      expect(
        await isCurrentUserSubscribedToTarget({
          req,
          targetCollection: 'companies',
          targetID: 'company',
        }),
      ).toBe(false)
    }, Promise.resolve())
    expect(req.payload.find).toHaveBeenCalledTimes(1)
  })

  it('skips author lookups for anonymous readers, who may not read users', async () => {
    const req = mockDeep<PayloadRequest>()
    Object.assign(req, { payloadDataLoader: getDataLoader(req), user: null })
    const doc = await populateAuthors(
      Object.assign(mock<Parameters<CollectionAfterReadHook>[0]>(), {
        req,
        doc: { id: 'post', authors: ['author'] },
      }),
    )
    expect(doc.populatedAuthors).toEqual([])
    expect(req.payload.find).not.toHaveBeenCalled()
  })

  it('answers isSubscribed for a whole page of different targets from one lookup', async () => {
    const req = signedInRequest()
    const subscribed = buildNotificationSubscriptionDocumentID({
      email: 'reader@example.test',
      targetCollection: 'companies',
      targetID: 'company-3',
    })
    req.payload.find.mockResolvedValue(subscriptionDocs([subscribed]))
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        isCurrentUserSubscribedToTarget({ req, targetCollection: 'companies', targetID: `company-${index}` }),
      ),
    )
    expect(results.filter(Boolean)).toHaveLength(1)
    expect(results[3]).toBe(true)
    expect(req.payload.find).toHaveBeenCalledTimes(1)
    expect(req.payload.find).toHaveBeenCalledWith(
      expect.objectContaining({ pagination: false, where: { email: { equals: 'reader@example.test' } } }),
    )
  })

  it('looks subscriptions up again after a subscription changes in the same request', async () => {
    const req = signedInRequest()
    const target = { req, targetCollection: 'jobs' as const, targetID: 'job' }
    req.payload.find.mockResolvedValueOnce(subscriptionDocs([]))
    expect(await isCurrentUserSubscribedToTarget(target)).toBe(false)
    clearCachedSubscribedNotificationIDs(req)
    req.payload.find.mockResolvedValueOnce(
      subscriptionDocs([
        buildNotificationSubscriptionDocumentID({ email: 'reader@example.test', targetCollection: 'jobs', targetID: 'job' }),
      ]),
    )
    expect(await isCurrentUserSubscribedToTarget(target)).toBe(true)
    expect(req.payload.find).toHaveBeenCalledTimes(2)
  })

  it('reads crypto rates once for a page of products whose read hooks run concurrently', async () => {
    const req = mockDeep<PayloadRequest>()
    const kvGet = vi.fn().mockResolvedValue({
      cachedAtISO: new Date().toISOString(),
      rates: { ethereum: { nativePerStable: '0.0004' } },
    })
    Object.assign(req, { payload: { kv: { get: kvGet } } })
    const docs = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        populateProductCryptoPrices(
          Object.assign(mock<Parameters<CollectionAfterReadHook>[0]>(), {
            req,
            doc: { id: `product-${index}`, priceInUSD: 1000, priceInUSDEnabled: true },
          }),
        ),
      ),
    )
    expect(kvGet).toHaveBeenCalledTimes(1)
    expect(docs.every((doc) => typeof doc.priceInETH === 'string')).toBe(true)
  })
})
