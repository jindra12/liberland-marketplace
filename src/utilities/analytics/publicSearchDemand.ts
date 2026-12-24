import type { Payload } from 'payload'

import { rewriteSearchWhere } from '@/search/relevance'
import {
  getSearchDemandData,
  type SearchDemandData,
  type SearchDemandOverview,
  type SearchDemandSource,
  type SearchDemandTerm,
} from './searchDemand'

/** Searches each public list shows. */
export const PUBLIC_SEARCH_DEMAND_LIMIT = 50
/** Searches read from each ranking (most searchers, most searches that found nothing) before filtering. */
const PUBLIC_SEARCH_DEMAND_SCAN_LIMIT = 100
const PUBLIC_SEARCH_DEMAND_CACHE_MS = 5 * 60 * 1000
const PUBLIC_SEARCH_TERM_MAX_LENGTH = 80
/** Searchers of one search that one network can account for: a household, an office or a server that acts for others. */
const PUBLIC_SEARCHERS_PER_NETWORK = 5

/**
 * Searches that may hold someone's contact details or an identifier stay off the public page: e-mail addresses and
 * handles, links, site names and pieces of them (`format=jsonld`, which broken crawlers send), phone or document
 * numbers (seven digits or more), and long codes such as wallet addresses. "node.js" is not a site name.
 */
const PRIVATE_SEARCH_PATTERNS = [
  /@/,
  /https?:|www\.|=/i,
  /[\p{L}\p{N}]\.(?!js\b)\p{L}{2,}/iu,
  /(?:\d[\s().+/-]*){7,}/,
  /[\p{L}\p{N}]{25,}/u,
]
/** A search needs a letter or a digit to say what someone wanted. */
const SEARCH_WORD_PATTERN = /[\p{L}\p{N}]/u

export type PublicSearchDemandTerm = {
  /** The search, lowercased with spaces collapsed. */
  term: string
  searches: number
  /** Different people or agents who ran it, at most five for each network they searched from. */
  searchers: number
  /** Times it found nothing when it ran. */
  noResultSearches: number
  /** UTC day it last ran, YYYY-MM-DD. */
  lastSearchedOn: string
  /** Where it was run: web, mcp, api or a2a. */
  sources: string[]
  /** Listings it finds now, across every tribe. 0 means it is still unmatched. */
  matchesNow: number
}

export type PublicSearchDemandData = {
  days: number
  generatedAt: string
  overview: SearchDemandOverview
  sources: SearchDemandSource[]
  /** The most searched, by how many different people or agents ran them. */
  searches: PublicSearchDemandTerm[]
  /** Searches that find nothing now, most wanted first. */
  unmatched: PublicSearchDemandTerm[]
  /** Searches left out: no words, or what looked like contact details, links or identifiers. */
  hiddenSearches: number
}

export const isPublicSearchTerm = (term: string): boolean =>
  term.length <= PUBLIC_SEARCH_TERM_MAX_LENGTH &&
  SEARCH_WORD_PATTERN.test(term) &&
  !PRIVATE_SEARCH_PATTERNS.some((pattern) => pattern.test(term))

const countPublicSearchers = (term: SearchDemandTerm): number =>
  Math.min(term.searchers, term.networks * PUBLIC_SEARCHERS_PER_NETWORK)

/** Searches wanted from several networks first. */
const byDemand = (first: SearchDemandTerm, second: SearchDemandTerm) =>
  second.networks - first.networks ||
  countPublicSearchers(second) - countPublicSearchers(first) ||
  second.searches - first.searches ||
  first.term.localeCompare(second.term)

const toPublicTerm = async (
  term: SearchDemandTerm,
  countMatches: (term: string) => Promise<number>,
): Promise<PublicSearchDemandTerm> => ({
  term: term.term,
  searches: term.searches,
  searchers: countPublicSearchers(term),
  noResultSearches: term.noResultSearches,
  lastSearchedOn: new Date(term.lastSearchedAt).toISOString().slice(0, 10),
  sources: [...term.sources].sort(),
  matchesNow: await countMatches(term.term),
})

/** The public view of the search demand report, with what each search finds today. */
export const buildPublicSearchDemand = async (
  data: SearchDemandData,
  countMatches: (term: string) => Promise<number>,
): Promise<PublicSearchDemandData> => {
  const scanned = [...data.topSearches, ...data.unmetSearches].filter(
    (term, index, terms) => terms.findIndex((other) => other.term === term.term) === index,
  )
  const shown = scanned.filter((term) => isPublicSearchTerm(term.term)).sort(byDemand)
  const terms = await Promise.all(shown.map((term) => toPublicTerm(term, countMatches)))
  const topTerms = new Set(data.topSearches.map((term) => term.term))
  return {
    days: data.days,
    generatedAt: data.generatedAt,
    overview: data.overview,
    sources: data.sources,
    searches: terms.filter((term) => topTerms.has(term.term)).slice(0, PUBLIC_SEARCH_DEMAND_LIMIT),
    unmatched: terms.filter((term) => term.matchesNow === 0).slice(0, PUBLIC_SEARCH_DEMAND_LIMIT),
    hiddenSearches: scanned.length - shown.length,
  }
}

/** Listings a search finds now: the same word search the website runs, without paging or ranking. */
const countSearchMatches = async (payload: Payload, term: string): Promise<number> => {
  const result = await payload.db.count({
    collection: 'search',
    where: rewriteSearchWhere({ title: { contains: term } }).where,
  })
  return result.totalDocs
}

const cachedReports = new Map<number, { expiresAt: number; report: Promise<PublicSearchDemandData> }>()

/** Builds the report at most every five minutes per period, however many people open the page. */
export const getPublicSearchDemand = (
  payload: Payload,
  days: number,
  now = Date.now(),
): Promise<PublicSearchDemandData> => {
  const cached = cachedReports.get(days)
  if (cached && cached.expiresAt > now) {
    return cached.report
  }
  const report = getSearchDemandData({ days, limit: PUBLIC_SEARCH_DEMAND_SCAN_LIMIT, now }).then((data) =>
    buildPublicSearchDemand(data, (term) => countSearchMatches(payload, term)),
  )
  cachedReports.set(days, { expiresAt: now + PUBLIC_SEARCH_DEMAND_CACHE_MS, report })
  report.catch(() => cachedReports.delete(days))
  return report
}
