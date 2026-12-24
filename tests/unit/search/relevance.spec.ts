import { describe, expect, it } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import type { PaginatedDocs, PayloadRequest, SanitizedCollectionConfig, Where } from 'payload'

import { buildSearchKeywords, parseSearchQuery } from '@/search/keywords'
import {
  applyRankedPage,
  rankSearchDocs,
  rewriteSearchWhere,
  sliceRankedPage,
} from '@/search/relevance'
import { applySearchRanking, normalizeSearchQuery } from '@/search/utils'

const unicorn = {
  title: 'Rental Management',
  description:
    'Rental (lease) management for owners of one or several rental properties in Luxembourg. Unicorn finds and ' +
    'screens tenants (including solvency checks), drafts the lease, carries out the inventory, collects and reviews ' +
    'the rent. See https://www.unicorn.lu/gestion-locative/ for details.',
}

/** What the rewritten where asks of one search entry: every word in the title, or starting a keyword. */
const matches = (query: string, entry: { title: string; keywords: string }) =>
  parseSearchQuery(query).terms.every(
    (term) =>
      entry.title.toLowerCase().includes(term.word) || entry.keywords.includes(` ${term.stem}`),
  )

const toEntry = (doc: { title: string; description: string }) => ({
  title: doc.title,
  keywords: buildSearchKeywords([doc.title, doc.description]),
})

describe('search words', () => {
  it('drops filler and request words and keeps one word per stem', () => {
    expect(parseSearchQuery('a company to manage my rental property').terms).toEqual([
      { stem: 'manag', word: 'manage' },
      { stem: 'rental', word: 'rental' },
      { stem: 'properti', word: 'property' },
    ])
    expect(parseSearchQuery('renting rent').terms).toEqual([{ stem: 'rent', word: 'renting' }])
    expect(parseSearchQuery('the').terms).toEqual([{ stem: 'the', word: 'the' }])
    expect(parseSearchQuery('IT services').terms).toEqual([{ stem: 'it', word: 'it' }])
    expect(parseSearchQuery(' — ').terms).toEqual([])
  })

  it('indexes the stems of a listing, without links, delimited for word-start matches', () => {
    const keywords = buildSearchKeywords([unicorn.title, unicorn.description, null])

    expect(keywords.startsWith(' ')).toBe(true)
    expect(keywords.endsWith(' ')).toBe(true)
    expect(keywords).toContain(' properti ')
    expect(keywords).toContain(' manag ')
    expect(keywords).toContain(' luxembourg ')
    expect(keywords).not.toContain('https')
    expect(keywords).not.toContain(' locat')
    expect(buildSearchKeywords([null, ''])).toBe('')
  })

  it('finds a listing by any of the words its title and description use', () => {
    const entry = toEntry(unicorn)

    ;[
      'property management',
      'rental property',
      'property manager',
      'rental property management',
      'manage rental property',
      'a company to manage my rental property',
      'rental management',
      'rental',
      'rent',
      'luxembourg',
      'lease',
      'tenant',
      'Luxembourg rental properties',
    ].forEach((query) => expect(matches(query, entry), query).toBe(true))
    ;['steam', 'coffee', 'rental yacht', 'gestion locative'].forEach((query) =>
      expect(matches(query, entry), query).toBe(false),
    )
  })
})

describe('search where rewriting', () => {
  it('replaces the title phrase search with one condition per word, keeping the other filters', () => {
    const docFilter: Where = { and: [{ 'doc.relationTo': { equals: 'products' } }] }
    const rewritten = rewriteSearchWhere({
      and: [{ AND: [{ and: [{ title: { contains: 'property management' } }] }, docFilter] }],
    })

    expect(rewritten.query).toBe('property management')
    expect(rewritten.where).toEqual({
      and: [
        {
          AND: [
            {
              and: [
                {
                  and: [
                    { or: [{ title: { contains: 'property' } }, { keywords: { contains: ' properti' } }] },
                    { or: [{ title: { contains: 'management' } }, { keywords: { contains: ' manag' } }] },
                  ],
                },
              ],
            },
            docFilter,
          ],
        },
      ],
    })
  })

  it('handles a title search beside other fields and leaves other queries alone', () => {
    expect(
      rewriteSearchWhere({
        title: { like: 'rental' },
        'doc.relationTo': { equals: 'products' },
      }),
    ).toEqual({
      query: 'rental',
      where: {
        and: [
          { 'doc.relationTo': { equals: 'products' } },
          { and: [{ or: [{ title: { contains: 'rental' } }, { keywords: { contains: ' rental' } }] }] },
        ],
      },
    })
    const other: Where = { 'doc.value': { equals: 'abc' } }
    expect(rewriteSearchWhere(other)).toEqual({ where: other })
    expect(rewriteSearchWhere({ title: { contains: ' — ' } })).toEqual({
      where: { title: { contains: ' — ' } },
    })
  })
})

describe('search ranking', () => {
  it('ranks titles holding the words above descriptions holding them', () => {
    const docs = [
      { id: 'description-only', title: 'Unicorn Real Estate' },
      { id: 'one-title-word', title: 'Property Services' },
      { id: 'exact-title', title: 'Property Management' },
      { id: 'both-title-words', title: 'Management of your rental property' },
      { id: 'second-description-only', title: 'Atlas Yachts' },
    ]

    expect(rankSearchDocs(docs, 'property management').map((doc) => doc.id)).toEqual([
      'exact-title',
      'both-title-words',
      'one-title-word',
      'description-only',
      'second-description-only',
    ])
  })

  it('prefers a whole title word to a word that only starts with the search', () => {
    const docs = [
      { id: 'prefix', title: 'Rental Management' },
      { id: 'word', title: 'Rent a car' },
    ]

    expect(rankSearchDocs(docs, 'rent').map((doc) => doc.id)).toEqual(['word', 'prefix'])
  })

  it('prefers a whole word in the description to a longer word that starts with the search', () => {
    const docs = [
      { id: 'at-least', title: 'Night Flying Rating', keywords: ' night fli rate least hour ' },
      { id: 'leases', title: 'Rental Management', keywords: ' rental manag leas tenant ' },
      { id: 'leasing', title: 'Aircraft Sales & Leasing', keywords: ' aircraft sale leas ' },
    ]

    expect(rankSearchDocs(docs, 'lease').map((doc) => doc.id)).toEqual([
      'leasing',
      'leases',
      'at-least',
    ])
  })

  it('pages the ranked list and reports its paging', () => {
    const ranked = sliceRankedPage(['a', 'b', 'c', 'd', 'e'], 2, 2)
    const result: PaginatedDocs<{ id: string }> = {
      docs: [{ id: 'd' }, { id: 'c' }],
      hasNextPage: false,
      hasPrevPage: false,
      limit: 2,
      page: 1,
      pagingCounter: 1,
      totalDocs: 2,
      totalPages: 1,
    }

    expect(ranked.ids).toEqual(['c', 'd'])
    expect(applyRankedPage(result, ranked)).toEqual({
      docs: [{ id: 'c' }, { id: 'd' }],
      hasNextPage: true,
      hasPrevPage: true,
      limit: 2,
      nextPage: 3,
      page: 2,
      pagingCounter: 3,
      prevPage: 1,
      totalDocs: 5,
      totalPages: 3,
    })
    expect(sliceRankedPage(['a', 'b'], 1, 0).ids).toEqual(['a', 'b'])
  })
})

describe('search hooks', () => {
  const collection = mockDeep<SanitizedCollectionConfig>({
    flattenedFields: [
      { name: 'title', type: 'text' },
      { name: 'keywords', type: 'textarea' },
      { name: 'expiresAt', type: 'date' },
    ],
  })

  const createReq = (docs: Array<{ id: string; title: string }>) => {
    const req = mockDeep<PayloadRequest>()
    req.payload.db.find.mockResolvedValue({
      docs,
      hasNextPage: false,
      hasPrevPage: false,
      limit: 0,
      page: 1,
      pagingCounter: 1,
      totalDocs: docs.length,
      totalPages: 1,
    })
    return req
  }

  type FindHookArgs = Extract<Parameters<typeof applySearchRanking>[0], { operation: 'find' }>['args']

  /** Runs the before hook on find arguments; it narrows them in place, as Payload's find then uses them. */
  const runHooks = async (req: PayloadRequest, page: number): Promise<FindHookArgs> => {
    const args: FindHookArgs = {
      collection: mockDeep(),
      limit: 2,
      page,
      req,
      where: { AND: [{ title: { contains: 'property management' } }] },
    }
    await normalizeSearchQuery({
      args,
      collection,
      context: {},
      operation: 'read',
      overrideAccess: true,
      req,
    })
    return args
  }

  it('narrows the query to the ranked page and restores rank order and totals afterwards', async () => {
    const req = createReq([
      { id: 'description-only', title: 'Unicorn Real Estate' },
      { id: 'exact', title: 'Property Management' },
      { id: 'one-word', title: 'Property Services' },
    ])
    const args = await runHooks(req, 1)

    expect(args.page).toBe(1)
    expect(args.where).toEqual({ id: { in: ['exact', 'one-word'] } })
    expect(req.payload.db.find).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'search', pagination: false, select: { keywords: true, title: true } }),
    )

    const result = applySearchRanking({
      args,
      collection: mockDeep(),
      operation: 'find',
      req,
      result: {
        docs: [{ id: 'one-word' }, { id: 'exact' }],
        hasNextPage: false,
        hasPrevPage: false,
        limit: 2,
        page: 1,
        pagingCounter: 1,
        totalDocs: 2,
        totalPages: 1,
      },
    })

    expect(result).toMatchObject({
      docs: [{ id: 'exact' }, { id: 'one-word' }],
      hasNextPage: true,
      totalDocs: 3,
      totalPages: 2,
    })
  })

  it('keeps the word search when the page is past the results or ranking fails', async () => {
    const pastEnd = await runHooks(createReq([{ id: 'only', title: 'Property Management' }]), 5)
    expect(pastEnd.page).toBe(5)
    expect(JSON.stringify(pastEnd.where)).toContain('" properti"')

    const failing = mockDeep<PayloadRequest>()
    failing.payload.db.find.mockRejectedValue(new Error('database down'))
    const failed = await runHooks(failing, 1)
    expect(JSON.stringify(failed.where)).toContain('" manag"')
    expect(failing.payload.logger.error).toHaveBeenCalledOnce()
  })
})
