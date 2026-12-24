import { describe, expect, it } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { PaginatedDocs, PayloadRequest, Where } from 'payload'

import type { Company } from '@/payload-types'
import {
  SEARCH_MAX_TERMS,
  SEARCH_TEXT_MAX_LENGTH,
  SEARCH_WHERE_MAX_CLAUSES,
  SEARCH_WHERE_MAX_DEPTH,
} from '@/search/constants'
import { parseSearchQuery } from '@/search/keywords'
import { type applySearchRanking, normalizeSearchQuery } from '@/search/utils'

type FindHookArgs = Extract<Parameters<typeof applySearchRanking>[0], { operation: 'find' }>['args']

describe('search text budget', () => {
  it('reads the start of a very long search and asks for a bounded number of words', () => {
    const words = Array.from({ length: 2000 }, (_, index) => `w${index}`)
    const { phrase, terms } = parseSearchQuery(words.join(' '))

    expect(terms).toHaveLength(SEARCH_MAX_TERMS)
    expect(terms[0]).toEqual({ stem: 'w0', word: 'w0' })
    expect(phrase.length).toBeLessThanOrEqual(SEARCH_TEXT_MAX_LENGTH)
  })

  it('drops the word an overlong search is cut in', () => {
    const { terms } = parseSearchQuery(`${'rental '.repeat(80)}management`)

    expect(terms).toEqual([{ stem: 'rental', word: 'rental' }])
  })

  it('leaves an ordinary sentence whole', () => {
    expect(parseSearchQuery('rental property management in Luxembourg').terms).toHaveLength(4)
  })
})

describe('search filter budget', () => {
  const publicCompanies = { doc: { value: { isPrivate: false } } }

  const createReq = () => {
    const req = mockDeep<PayloadRequest>()
    req.context = {}
    req.payload.find.mockImplementation(async (options) => {
      // Payload's Local API gives the request a new context object on every call.
      Object.assign(options.req ?? {}, { context: { ...options.req?.context } })
      return mock<PaginatedDocs<Company>>({ docs: [mock<Company>({ id: 'public-company' })] })
    })
    return req
  }

  const search = async (req: PayloadRequest, where: object) => {
    const args: FindHookArgs = { collection: mockDeep(), req, where: where as Where }
    await normalizeSearchQuery({ args, collection: mockDeep(), context: {}, operation: 'read', req })
    return args.where
  }

  it('loads the public companies once per request, however many filters ask for them', async () => {
    const req = createReq()
    const [first] = await Promise.all([
      search(req, { OR: [publicCompanies, publicCompanies, publicCompanies] }),
      search(req, { AND: [publicCompanies] }),
    ])
    await search(req, publicCompanies)

    expect(req.payload.find).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(first).match(/public-company/g)).toHaveLength(3)
  })

  it('refuses a filter with too many conditions or levels and says what to do', async () => {
    const req = createReq()
    const nest = (depth: number): object =>
      depth === 0 ? { slug: { equals: 'a' } } : { and: [nest(depth - 1)] }

    await expect(
      search(req, { OR: Array.from({ length: SEARCH_WHERE_MAX_CLAUSES + 1 }, () => publicCompanies) }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('split the search') })
    await expect(
      search(req, { OR: Array.from({ length: SEARCH_WHERE_MAX_CLAUSES + 1 }, () => ({})) }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(search(req, nest(SEARCH_WHERE_MAX_DEPTH))).rejects.toMatchObject({ status: 400 })
    await expect(search(req, nest(3))).resolves.toBeDefined()
    expect(req.payload.find).not.toHaveBeenCalled()
  })
})
