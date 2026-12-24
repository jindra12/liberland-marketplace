import type { Document } from 'mongodb'
import { ensureAnalyticsSchema, getAnalyticsCollection } from './database'
import { SEARCH_EVENT_TYPE } from './search'

const DAY_IN_MS = 24 * 60 * 60 * 1000

export const SEARCH_DEMAND_DAY_OPTIONS = [7, 30, 90] as const
export const DEFAULT_SEARCH_DEMAND_DAYS = 30
export const DEFAULT_SEARCH_DEMAND_LIMIT = 25
export const MAX_SEARCH_DEMAND_LIMIT = 200

export type SearchDemandTerm = {
  lastSearchedAt: number
  /** Different networks it was searched from, as the server saw them. */
  networks: number
  noResultSearches: number
  searchers: number
  searches: number
  sources: string[]
  term: string
}

export type SearchDemandOverview = {
  distinctTerms: number
  noResultSearches: number
  searchers: number
  searches: number
}

export type SearchDemandSource = {
  count: number
  source: string
}

export type SearchDemandData = {
  days: number
  generatedAt: string
  overview: SearchDemandOverview
  sources: SearchDemandSource[]
  topSearches: SearchDemandTerm[]
  unmetSearches: SearchDemandTerm[]
}

type CountRow = { count: number }

type OverviewRow = { noResultSearches: number; searches: number }

type SearchDemandFacets = {
  overview: OverviewRow[]
  searchers: CountRow[]
  sources: SearchDemandSource[]
  terms: CountRow[]
  topSearches: SearchDemandTerm[]
  unmetSearches: SearchDemandTerm[]
}

const noResultExpression = { $cond: [{ $eq: ['$metadata.resultCount', 0] }, 1, 0] }

/**
 * One row per normalized search: how often it ran, how many different people or agents ran it, from how many networks,
 * and how often it found nothing. Searches from several networks come first.
 */
const buildTermStages = (limit: number, sortField: 'noResultSearches' | 'searchers'): Document[] => [
  {
    $group: {
      _id: '$metadata.searchKey',
      lastSearchedAt: { $max: '$timestamp' },
      // Searches stored before networks were counted have none; each of their searchers counts as one.
      networks: { $addToSet: { $ifNull: ['$metadata.requestNetwork', '$visitor_id'] } },
      noResultSearches: { $sum: noResultExpression },
      searchers: { $addToSet: '$visitor_id' },
      searches: { $sum: 1 },
      sources: { $addToSet: '$metadata.source' },
    },
  },
  {
    $project: {
      _id: 0,
      lastSearchedAt: 1,
      networks: { $size: '$networks' },
      noResultSearches: 1,
      searchers: { $size: '$searchers' },
      searches: 1,
      sources: 1,
      term: '$_id',
    },
  },
  { $sort: { networks: -1, [sortField]: -1, searchers: -1, searches: -1, term: 1 } },
  { $limit: limit },
]

/** Searches since `days` ago, grouped into what people look for and what they look for but don't find. */
export const buildSearchDemandPipeline = ({
  limit,
  since,
}: {
  limit: number
  since: number
}): Document[] => [
  {
    $match: {
      type: SEARCH_EVENT_TYPE,
      timestamp: { $gte: since },
      'metadata.searchKey': { $type: 'string' },
    },
  },
  {
    $facet: {
      overview: [
        {
          $group: {
            _id: null,
            noResultSearches: { $sum: noResultExpression },
            searches: { $sum: 1 },
          },
        },
      ],
      searchers: [{ $group: { _id: '$visitor_id' } }, { $count: 'count' }],
      sources: [
        { $group: { _id: { $ifNull: ['$metadata.source', 'unknown'] }, count: { $sum: 1 } } },
        { $project: { _id: 0, count: 1, source: '$_id' } },
        { $sort: { count: -1, source: 1 } },
      ],
      terms: [{ $group: { _id: '$metadata.searchKey' } }, { $count: 'count' }],
      topSearches: buildTermStages(limit, 'searchers'),
      unmetSearches: [
        { $match: { 'metadata.resultCount': 0 } },
        ...buildTermStages(limit, 'noResultSearches'),
      ],
    },
  },
]

export const parseSearchDemandDays = (value: null | string | string[] | undefined) => {
  const parsed = Number(Array.isArray(value) ? value[0] : value)
  return SEARCH_DEMAND_DAY_OPTIONS.find((option) => option === parsed) ?? DEFAULT_SEARCH_DEMAND_DAYS
}

export const parseSearchDemandLimit = (value: null | string | undefined) => {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1) {
    return DEFAULT_SEARCH_DEMAND_LIMIT
  }
  return Math.min(parsed, MAX_SEARCH_DEMAND_LIMIT)
}

export const getSearchDemandData = async ({
  days = DEFAULT_SEARCH_DEMAND_DAYS,
  limit = DEFAULT_SEARCH_DEMAND_LIMIT,
  now = Date.now(),
}: {
  days?: number
  limit?: number
  now?: number
}): Promise<SearchDemandData> => {
  await ensureAnalyticsSchema()
  const collection = await getAnalyticsCollection()
  const [facets] = await collection
    .aggregate<SearchDemandFacets>(buildSearchDemandPipeline({ limit, since: now - days * DAY_IN_MS }), {
      allowDiskUse: true,
    })
    .toArray()
  const overview = facets?.overview[0]

  return {
    days,
    generatedAt: new Date(now).toISOString(),
    overview: {
      distinctTerms: facets?.terms[0]?.count ?? 0,
      noResultSearches: overview?.noResultSearches ?? 0,
      searchers: facets?.searchers[0]?.count ?? 0,
      searches: overview?.searches ?? 0,
    },
    sources: facets?.sources ?? [],
    topSearches: facets?.topSearches ?? [],
    unmetSearches: facets?.unmetSearches ?? [],
  }
}
