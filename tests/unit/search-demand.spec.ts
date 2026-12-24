import { describe, expect, it } from 'vitest'

import { normalizeSearchKey } from '@/utilities/analytics/search'
import {
  buildSearchDemandPipeline,
  parseSearchDemandDays,
  parseSearchDemandLimit,
} from '@/utilities/analytics/searchDemand'
import { analyticsTrackInputSchema } from '@/utilities/analytics/tracking'

const searchInput = (metadata: Record<string, string | number>) => ({
  metadata,
  type: 'search',
})

describe('search events', () => {
  it('stores a normalized key so spellings of one search group together', () => {
    const parsed = analyticsTrackInputSchema.parse(
      searchInput({ query: '  Coffee   SHOP ', resultCount: 3, source: 'web' }),
    )

    expect(parsed.metadata).toMatchObject({
      query: 'Coffee   SHOP',
      resultCount: 3,
      searchKey: 'coffee shop',
      source: 'web',
    })
  })

  it('keeps extra metadata such as per-category counts', () => {
    const parsed = analyticsTrackInputSchema.parse({
      metadata: { query: 'jobs', resultCount: 0, resultCounts: { jobs: 0 }, source: 'mcp', tool: 'search_entities' },
      type: 'search',
    })

    expect(parsed.metadata).toMatchObject({ resultCounts: { jobs: 0 }, searchKey: 'jobs', tool: 'search_entities' })
  })

  it('rejects a search without a query, result count or known source', () => {
    expect(analyticsTrackInputSchema.safeParse(searchInput({ resultCount: 1, source: 'web' })).success).toBe(false)
    expect(analyticsTrackInputSchema.safeParse(searchInput({ query: 'tea', source: 'web' })).success).toBe(false)
    expect(
      analyticsTrackInputSchema.safeParse(searchInput({ query: 'tea', resultCount: 1, source: 'email' })).success,
    ).toBe(false)
    expect(
      analyticsTrackInputSchema.safeParse(searchInput({ query: '   ', resultCount: 1, source: 'web' })).success,
    ).toBe(false)
  })

  it('leaves other event types alone', () => {
    const parsed = analyticsTrackInputSchema.parse({ metadata: { query: 'Tea' }, type: 'pageview' })

    expect(parsed.metadata).toEqual({ query: 'Tea' })
  })

  it('normalizes width, case and whitespace', () => {
    expect(normalizeSearchKey('Ｃｏｆｆｅｅ\t\nBeans')).toBe('coffee beans')
  })
})

describe('search demand report', () => {
  it('reads only search events inside the window', () => {
    const [match, facet] = buildSearchDemandPipeline({ limit: 10, since: 1000 })

    expect(match).toEqual({
      $match: { 'metadata.searchKey': { $type: 'string' }, timestamp: { $gte: 1000 }, type: 'search' },
    })
    expect(facet.$facet.unmetSearches[0]).toEqual({ $match: { 'metadata.resultCount': 0 } })
    expect(facet.$facet.topSearches.at(-1)).toEqual({ $limit: 10 })
    expect(Object.keys(facet.$facet.topSearches.at(-2).$sort)[0]).toBe('networks')
  })

  it('accepts only the offered periods and caps the row limit', () => {
    expect(parseSearchDemandDays('7')).toBe(7)
    expect(parseSearchDemandDays(['90'])).toBe(90)
    expect(parseSearchDemandDays('15')).toBe(30)
    expect(parseSearchDemandDays(undefined)).toBe(30)
    expect(parseSearchDemandLimit('500')).toBe(200)
    expect(parseSearchDemandLimit('abc')).toBe(25)
    expect(parseSearchDemandLimit(null)).toBe(25)
  })
})

describe('search demand panel', () => {
  it('lists what was searched, what found nothing, and where searches came from', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { default: AdminSearchDemandPanel } = await import(
      '@/components/AdminAnalyticsView/AdminSearchDemandPanel'
    )
    const term = {
      lastSearchedAt: Date.UTC(2026, 11, 10, 12),
      networks: 3,
      noResultSearches: 0,
      searchers: 4,
      searches: 9,
      sources: ['web', 'mcp'],
      term: 'coffee beans',
    }
    const html = renderToStaticMarkup(
      AdminSearchDemandPanel({
        searchDemand: {
          days: 7,
          generatedAt: new Date(Date.UTC(2026, 11, 10, 13)).toISOString(),
          overview: { distinctTerms: 2, noResultSearches: 3, searchers: 5, searches: 12 },
          sources: [
            { count: 8, source: 'web' },
            { count: 4, source: 'mcp' },
          ],
          topSearches: [term],
          unmetSearches: [{ ...term, noResultSearches: 3, searchers: 2, searches: 3, sources: ['mcp'], term: 'submarine rental' }],
        },
      }),
    )

    expect(html).toContain('Search demand')
    expect(html).toContain('coffee beans')
    expect(html).toContain('MCP agents, Website')
    expect(html).toContain('Searched but not found')
    expect(html).toContain('submarine rental')
    expect(html).toContain('By source: Website 8 · MCP agents 4')
    expect(html).toContain('aria-current="true"')
    expect(html).toContain('href="/admin/analytics?searchDays=30#search-demand"')
  })

  it('says when nothing was searched', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { default: AdminSearchDemandPanel } = await import(
      '@/components/AdminAnalyticsView/AdminSearchDemandPanel'
    )
    const html = renderToStaticMarkup(
      AdminSearchDemandPanel({
        searchDemand: {
          days: 30,
          generatedAt: new Date().toISOString(),
          overview: { distinctTerms: 0, noResultSearches: 0, searchers: 0, searches: 0 },
          sources: [],
          topSearches: [],
          unmetSearches: [],
        },
      }),
    )

    expect(html).toContain('No searches in this period.')
    expect(html).toContain('Every search in this period found something.')
    expect(html).not.toContain('By source:')
  })
})
