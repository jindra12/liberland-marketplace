import { describe, expect, it } from 'vitest'

import { buildPublicSearchDemand, isPublicSearchTerm } from '@/utilities/analytics/publicSearchDemand'
import type { SearchDemandData, SearchDemandTerm } from '@/utilities/analytics/searchDemand'

const term = (name: string, searchers: number, noResultSearches = 0, networks = searchers): SearchDemandTerm => ({
  lastSearchedAt: Date.UTC(2026, 11, 10, 21, 3),
  networks,
  noResultSearches,
  searchers,
  searches: searchers + 1,
  sources: ['web', 'mcp'],
  term: name,
})

const report = (topSearches: SearchDemandTerm[], unmetSearches: SearchDemandTerm[]): SearchDemandData => ({
  days: 30,
  generatedAt: '2026-12-11T08:00:00.000Z',
  overview: { distinctTerms: 5, noResultSearches: 4, searchers: 6, searches: 12 },
  sources: [{ count: 12, source: 'web' }],
  topSearches,
  unmetSearches,
})

describe('public search demand', () => {
  it('keeps contact details, links, identifiers and wordless searches off the public page', () => {
    expect(isPublicSearchTerm('property management')).toBe(true)
    expect(isPublicSearchTerm('iphone 15 pro 256gb')).toBe(true)
    expect(isPublicSearchTerm('jane@example.com')).toBe(false)
    expect(isPublicSearchTerm('@janedoe')).toBe(false)
    expect(isPublicSearchTerm('https://example.com/listing')).toBe(false)
    expect(isPublicSearchTerm('+421 905 123 456')).toBe(false)
    expect(isPublicSearchTerm('0x52908400098527886e0f7030069857d2e4169ee7')).toBe(false)
    expect(isPublicSearchTerm('a'.repeat(81))).toBe(false)
    expect(isPublicSearchTerm('`')).toBe(false)
    expect(isPublicSearchTerm('coffee.u0026format=jsonldu0026format=jsonld')).toBe(false)
    expect(isPublicSearchTerm('coffee.')).toBe(true)
    expect(isPublicSearchTerm('buy at example.com')).toBe(false)
    expect(isPublicSearchTerm('node.js developer')).toBe(true)
    expect(isPublicSearchTerm('web 3.0 agency')).toBe(true)
  })

  it('puts searches from several networks first and counts at most five searchers per network', async () => {
    const data = await buildPublicSearchDemand(
      report([term('one network', 300, 0, 1), term('coffee', 2), term('tea', 7, 0, 2)], []),
      async () => 1,
    )

    expect(data.searches.map((search) => [search.term, search.searchers])).toEqual([
      ['tea', 7],
      ['coffee', 2],
      ['one network', 5],
    ])
  })

  it('says what each search finds today and lists the ones still unmatched, most wanted first', async () => {
    const matches: Record<string, number> = { coffee: 3, 'property management': 5, tenant: 0, 'yacht charter': 0 }
    const data = await buildPublicSearchDemand(
      report(
        [term('coffee', 4), term('property management', 2, 2), term('tenant', 1, 1), term('jane@example.com', 3)],
        [term('property management', 2, 2), term('yacht charter', 3, 3), term('tenant', 1, 1)],
      ),
      async (search) => matches[search],
    )

    expect(data.searches.map((search) => [search.term, search.matchesNow])).toEqual([
      ['coffee', 3],
      ['property management', 5],
      ['tenant', 0],
    ])
    expect(data.unmatched.map((search) => search.term)).toEqual(['yacht charter', 'tenant'])
    expect(data.hiddenSearches).toBe(1)
    expect(data.unmatched[0]).toEqual({
      lastSearchedOn: '2026-12-10',
      matchesNow: 0,
      noResultSearches: 3,
      searchers: 3,
      searches: 4,
      sources: ['mcp', 'web'],
      term: 'yacht charter',
    })
    expect(JSON.stringify(data)).not.toContain('jane@example.com')
  })
})
