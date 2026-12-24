export const indexedCollections = [
  'jobs',
  'companies',
  'identities',
  'products',
  'startups',
  'posts',
] as const

/** Words of a request that say nothing about what is wanted. "it" and "us" stay: they can mean IT and the US. */
export const SEARCH_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'best',
  'business',
  'by',
  'can',
  'companies',
  'company',
  'find',
  'for',
  'from',
  'good',
  'help',
  'i',
  'in',
  'is',
  'looking',
  'me',
  'my',
  'need',
  'of',
  'on',
  'or',
  'our',
  'provider',
  'service',
  'services',
  'some',
  'someone',
  'that',
  'the',
  'this',
  'to',
  'want',
  'we',
  'with',
  'you',
  'your',
])

/** Single letters left over from "owner's" or "e-commerce" would match almost everything. */
export const SEARCH_MIN_WORD_LENGTH = 2

export const SEARCH_KEYWORDS_MAX_LENGTH = 10000

/** Characters of a search that are read, and distinct words it can ask for. Text past either limit is ignored. */
export const SEARCH_TEXT_MAX_LENGTH = 500
export const SEARCH_MAX_TERMS = 32

/** A word in the title counts three times as much as one found only in the description. */
export const SEARCH_TITLE_TERM_WEIGHT = 3
export const SEARCH_DESCRIPTION_TERM_WEIGHT = 1
/**
 * A word equal to the searched word, not just starting with it: "rent" ranks "Rent a car" over "Rental", and "lease"
 * ranks a description about leases over one that says "at least".
 */
export const SEARCH_EXACT_WORD_BONUS = 1
/** The whole search, in order, in the title. */
export const SEARCH_TITLE_PHRASE_BONUS = 3
/** The title is exactly the search. */
export const SEARCH_TITLE_EXACT_BONUS = 2
/** Payload's page size when a query names none. */
export const SEARCH_DEFAULT_PAGE_SIZE = 10

/** Conditions one search filter may hold and how deep and/or groups may nest. The website sends three on one level. */
export const SEARCH_WHERE_MAX_CLAUSES = 100
export const SEARCH_WHERE_MAX_DEPTH = 10

/** Matches one search reads to rank by relevance. A longer list keeps its own order after the ranked ones. */
export const SEARCH_RANKED_MATCHES_MAX = 500
