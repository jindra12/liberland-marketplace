import { Types } from 'mongoose'
import { describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { Media } from '@/payload-types'
import type { PayloadRequest } from 'payload'

import { reindexSearch } from '@/search/reindex'
import { removeSearchEntries, replaceSearchIndex } from '@/search/replacement/utils'
import type { SearchReindexDoc } from '@/search/types'

describe('reindexSearch', () => {
  it('prepares published records across all pages before replacing the live index', async () => {
    const replace = vi.fn<(docs: SearchReindexDoc[]) => Promise<void>>(async () => {})
    const remove = vi.fn<(collection: string, ids: string[]) => Promise<void>>(async () => {})
    const logger = {
      info: vi.fn(),
    }
    const find = vi.fn(async ({ collection, page }: { collection: string; page: number }) => {
      if (collection !== 'products') {
        return {
          docs: [],
          hasNextPage: false,
        }
      }

      if (page === 1) {
        return {
          docs: [
            {
              _status: 'published',
              id: 'product-1',
              name: 'Product One',
              description: 'Managing rental properties in Luxembourg.',
              meta: { image: mock<Media>({ id: 'product-image' }) },
            },
            {
              _status: 'draft',
              id: 'product-2',
              name: 'Product Two',
            },
          ],
          hasNextPage: true,
        }
      }

      return {
        docs: [
          {
            _status: 'published',
            id: 'product-3',
            name: 'Product Three',
          },
        ],
        hasNextPage: false,
      }
    })

    const service = {
      req: mockDeep<PayloadRequest>(),
      payload: {
        replace,
        remove,
        find,
        findByID: vi.fn(async () => null),
        logger,
      },
    } satisfies Parameters<typeof reindexSearch>[0]

    const result = await reindexSearch(service)

    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'products',
        page: 1,
      }),
    )
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'products',
        page: 2,
      }),
    )
    expect(replace).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({
        doc: { relationTo: 'products', value: 'product-1' },
        title: 'Product One',
        keywords: ' product one manag rental properti luxembourg ',
        meta: expect.objectContaining({ image: 'product-image' }),
      }),
      expect.objectContaining({
        doc: { relationTo: 'products', value: 'product-3' },
        title: 'Product Three',
      }),
    ])
    expect(result).toHaveLength(6)
    expect(result.find((entry) => entry.collection === 'products')?.count).toBe(2)
    expect(remove).not.toHaveBeenCalled()
  })

  it('takes out records that were unpublished or deleted while the index was rebuilt', async () => {
    const records = new Map(['kept', 'unpublished', 'deleted'].map((id) => [id, 'published']))
    const remove = vi.fn<(collection: string, ids: string[]) => Promise<void>>(async () => {})
    const result = await reindexSearch({
      req: mockDeep<PayloadRequest>(),
      payload: {
        replace: async () => {
          records.set('unpublished', 'draft')
          records.delete('deleted')
        },
        remove,
        find: async ({ collection }) => ({
          docs:
            collection === 'companies'
              ? [...records].map(([id, _status]) => ({ id, _status, name: id }))
              : [],
          hasNextPage: false,
        }),
        findByID: async () => null,
        logger: { info: vi.fn() },
      },
    })

    expect(remove).toHaveBeenCalledExactlyOnceWith('companies', ['unpublished', 'deleted'])
    expect(result.find((entry) => entry.collection === 'companies')?.count).toBe(1)
  })
})

describe('rebuilt index entries', () => {
  const companyID = '65a1b2c3d4e5f60718293a4b'
  const createRequest = () => {
    const req = mockDeep<PayloadRequest>()
    Object.assign(req.payload, {
      collections: { companies: { customIDType: undefined }, identities: { customIDType: 'text' } },
    })
    return req
  }

  it('refer to their record the way Payload does, so later updates and deletions find them', async () => {
    const req = createRequest()
    const staging = mockDeep<PayloadRequest['payload']['db']['collections'][string]>()
    req.payload.db.collections.search.schema.clone.mockReturnValue(mockDeep())
    req.payload.db.connection.model.mockReturnValue(staging)
    const entry = { title: 'Entry', expiresAt: null, keywords: '', priority: 0 }
    await replaceSearchIndex(req, [
      { ...entry, doc: { relationTo: 'companies', value: companyID } },
      { ...entry, doc: { relationTo: 'identities', value: 'liberterra' } },
    ])

    expect(staging.insertMany.mock.calls[0][0]).toMatchObject([
      { doc: { relationTo: 'companies', value: new Types.ObjectId(companyID) } },
      { doc: { relationTo: 'identities', value: 'liberterra' } },
    ])
  })

  it('are removed by the id they are stored under', async () => {
    const req = createRequest()
    await removeSearchEntries(req, 'companies', [companyID])

    expect(req.payload.db.collections.search.deleteMany).toHaveBeenCalledExactlyOnceWith({
      'doc.relationTo': 'companies',
      'doc.value': { $in: [new Types.ObjectId(companyID)] },
    })
  })
})
