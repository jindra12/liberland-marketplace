import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mockDeep, mockReset } from 'vitest-mock-extended'
import { buildConfig, getPayload, type BaseDatabaseAdapter, type Payload, type Where } from 'payload'

import type { Search } from '@/payload-types'
import { marketplaceSearchPlugin } from '@/plugins/search'
import { indexedCollections, SEARCH_RANKED_MATCHES_MAX } from '@/search/constants'

const database = mockDeep<BaseDatabaseAdapter>()

/** The marketplace's search collection over small stand-ins for the collections its entries lead to. */
const loadPayload = async (): Promise<Payload> =>
  getPayload({
    config: buildConfig({
      secret: 'disposable-security-test-payload-secret',
      db: { defaultIDType: 'text', init: () => database },
      collections: [
        {
          slug: 'users',
          auth: true,
          fields: [],
        },
        {
          slug: 'media',
          access: { read: () => true },
          fields: [
            { name: 'alt', type: 'text' },
            { name: 'note', type: 'text', access: { read: () => false } },
          ],
        },
        ...indexedCollections.map((slug) => ({
          slug,
          access: { read: () => true },
          fields: [
            { name: 'title', type: 'text' as const },
            { name: 'isPrivate', type: 'checkbox' as const },
          ],
        })),
      ],
      plugins: [marketplaceSearchPlugin],
    }),
    disableDBConnect: true,
    disableOnInit: true,
  })

const page = (docs: Array<Partial<Search>>) => ({
  docs,
  hasNextPage: false,
  hasPrevPage: false,
  limit: 0,
  page: 1,
  pagingCounter: 1,
  totalDocs: docs.length,
  totalPages: 1,
})

const entries = [
  { id: 'description', title: 'Unicorn Real Estate', keywords: ' unicorn real estat rental ' },
  { id: 'title', title: 'Rental Management', keywords: ' rental manag ' },
]

describe('search filter access', () => {
  const payload = loadPayload()
  const search = async (where: Where, options: { limit?: number; page?: number } = {}) =>
    (await payload).find({
      collection: 'search',
      depth: 0,
      overrideAccess: false,
      where,
      ...options,
    })

  beforeAll(async () => {
    await payload
  }, 60_000)
  afterEach(() => {
    mockReset(database.find)
    mockReset(database.count)
  })

  it('refuses a filter on a field the caller cannot read before anything is read', async () => {
    database.find.mockResolvedValue(page(entries))
    await expect(
      search({ and: [{ title: { contains: 'rental' } }, { 'meta.image.note': { like: 'a' } }] }),
    ).rejects.toMatchObject({ status: 400 })
    expect(database.find).not.toHaveBeenCalled()
  })

  it('ranks the searches the website sends for an anonymous visitor', async () => {
    database.find.mockImplementation(async (args) =>
      args.collection === 'companies' ? page([{ id: 'public-company' }]) : page(entries),
    )
    const filter = {
      AND: [
        { title: { contains: 'rental' } },
        { doc: { relationTo: 'companies' } },
        { doc: { value: { isPrivate: false } } },
      ],
    }
    // GraphQL hands its relationship input to the hook as is, which the operator types do not describe.
    const result = await search(filter as object as Where)

    expect(result.docs.map((doc) => doc.id)).toEqual(['title', 'description'])
    expect(result.totalDocs).toBe(2)
    expect(database.find.mock.calls.at(-1)?.[0].where).toMatchObject({
      and: [{ id: { in: ['title', 'description'] } }],
    })
  })

  it('reads a bounded number of matches to rank and keeps the total and later pages of a longer list', async () => {
    const matches = Array.from({ length: SEARCH_RANKED_MATCHES_MAX + 1 }, (_, index) => ({
      id: `entry-${index}`,
      title: 'Rental',
      keywords: ' rental ',
    }))
    const total = SEARCH_RANKED_MATCHES_MAX * 3
    database.find.mockResolvedValue(page(matches))
    database.count.mockResolvedValue({ totalDocs: total })

    const first = await search({ title: { contains: 'rental' } }, { limit: 10 })
    expect(database.find.mock.calls[0][0].limit).toBe(SEARCH_RANKED_MATCHES_MAX + 1)
    expect(database.find.mock.calls[1][0].where).toMatchObject({
      and: [{ id: { in: matches.slice(0, 10).map((match) => match.id) } }],
    })
    expect(first.totalDocs).toBe(total)

    const lastRankedPage = SEARCH_RANKED_MATCHES_MAX / 10
    await search({ title: { contains: 'rental' } }, { limit: 10, page: lastRankedPage + 1 })
    expect(database.find.mock.calls.at(-1)?.[0].page).toBe(lastRankedPage + 1)
    expect(JSON.stringify(database.find.mock.calls.at(-1)?.[0].where)).toContain('" rental"')
  })
})
