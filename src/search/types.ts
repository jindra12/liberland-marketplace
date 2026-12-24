import type { Company, Search } from '@/payload-types'
import type { PayloadRequest } from 'payload'
import { indexedCollections } from './constants'

export type SearchIndexedCollectionSlug = (typeof indexedCollections)[number]

export type SearchCategoryDoc = {
  id?: string | number | null
  title?: string | null
}

export type SearchableDoc = {
  id: string | number
  _status?: string | null
  title?: string | null
  name?: string | null
  slug?: string | null
  /** Markdown body of companies, products, jobs, tribes and ventures. */
  description?: string | null
  /** Markdown body of posts. */
  content?: string | null
  /** End of a rent or event; it leaves search once this passes. */
  expiresAt?: string | null
  meta?: {
    title?: string | null
    description?: string | null
    image?: NonNullable<Search['meta']>['image']
  } | null
  categories?: Array<
    | string
    | number
    | {
        id?: string | number | null
        title?: string | null
      }
  > | null
}

export type SearchCollectionResult = {
  docs: SearchableDoc[]
  hasNextPage: boolean
}

export type SearchReindexDoc = {
  doc: Search['doc']
  title: string
  slug?: string | null
  meta?: {
    title?: string | null
    description?: string | null
    image?: NonNullable<Search['meta']>['image']
  }
  categories?: Array<{
    relationTo: 'categories'
    categoryID: string
    title: string
  }> | null
  expiresAt: string | null
  keywords: string
  priority: number
}

export type SearchReindexService = {
  req: PayloadRequest
  payload: {
    find: (args: {
      collection: SearchIndexedCollectionSlug
      depth: number
      limit: number
      overrideAccess: boolean
      page: number
    }) => Promise<SearchCollectionResult>
    findByID: (args: {
      collection: 'categories'
      depth: number
      id: string | number
      overrideAccess: boolean
      req?: Partial<PayloadRequest>
      select: {
        title: true
      }
    }) => Promise<SearchCategoryDoc | null>
    replace: (docs: SearchReindexDoc[]) => Promise<void>
    /** Take the entries of these records out of the live index. */
    remove: (collection: SearchIndexedCollectionSlug, ids: string[]) => Promise<void>
    logger: {
      info: (message: string) => void
    }
  }
}

export type SearchQueryTerm = {
  /** The word as typed, lowercased: matched anywhere in the title, like the old title search. */
  word: string
  /** Matched at the start of a word in the title, description and categories. */
  stem: string
}

export type ParsedSearchQuery = {
  /** The whole search as words, for the title phrase bonus. */
  phrase: string
  terms: SearchQueryTerm[]
}

/** One page of ranked results: the ids in rank order and the totals of the whole ranked list. */
export type RankedSearchPage = {
  ids: string[]
  totalDocs: number
  page: number
  limit: number
}

export type RankableSearchDoc = {
  id: string | number
  /** The indexed word stems, `" stem1 stem2 "`: tells a whole word from one that only starts with the search. */
  keywords?: string | null
  title?: string | null
}

export type SearchRequestContext = {
  /** Public companies the request's caller may read, loaded once however many filters ask for them. */
  publicCompanyIDs?: Promise<Array<Company['id']>>
}
