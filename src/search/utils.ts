import {
  APIError,
  type CollectionAfterOperationHook,
  type CollectionBeforeOperationHook,
  type PayloadRequest,
  type Sort,
  type Where,
} from 'payload'

import { activeListingWhere } from '@/listings/utils'
import type { Company, Search } from '@/payload-types'

import {
  SEARCH_DEFAULT_PAGE_SIZE,
  SEARCH_WHERE_MAX_CLAUSES,
  SEARCH_WHERE_MAX_DEPTH,
} from './constants'
import { applyRankedPage, rankSearchDocs, rewriteSearchWhere, sliceRankedPage } from './relevance'
import { searchRelationshipFilterSchema } from './schema'
import type { RankedSearchPage, SearchRequestContext } from './types'

const isWhereGroup = (path: string, constraint: Where[string]): constraint is Where[] =>
  ['and', 'or'].includes(path.toLowerCase()) && Array.isArray(constraint)

/** Every condition and every and/or member counts, so a group of empty members is bounded too. */
const countWhereClauses = (where: Where, depth = 1): number => {
  if (depth > SEARCH_WHERE_MAX_DEPTH) {
    throw new APIError(
      `Search filters may nest and/or groups at most ${SEARCH_WHERE_MAX_DEPTH} levels deep. Flatten the filter.`,
      400,
      undefined,
      true,
    )
  }
  return Object.entries(where).reduce(
    (total, [path, constraint]) =>
      isWhereGroup(path, constraint)
        ? constraint.reduce(
            (count, clause) => count + Math.max(1, countWhereClauses(clause, depth + 1)),
            total,
          )
        : total + 1,
    0,
  )
}

const assertSearchWhereSize = (where: Where) => {
  if (countWhereClauses(where) > SEARCH_WHERE_MAX_CLAUSES) {
    throw new APIError(
      `Search filters may hold at most ${SEARCH_WHERE_MAX_CLAUSES} conditions. Use the "in" operator for lists, or split the search.`,
      400,
      undefined,
      true,
    )
  }
}

const loadPublicCompanyIDs = async (req: PayloadRequest): Promise<Array<Company['id']>> => {
  const companies = await req.payload.find({
    collection: 'companies',
    where: { isPrivate: { not_equals: true } },
    select: { name: true },
    depth: 0,
    draft: false,
    pagination: false,
    limit: 0,
    overrideAccess: false,
    req,
  })
  return companies.docs.map((company) => company.id)
}

const getPublicCompanyIDs = (req: PayloadRequest): Promise<Array<Company['id']>> => {
  const loaded = (req.context as SearchRequestContext).publicCompanyIDs
  if (loaded) {
    return loaded
  }
  const loading = loadPublicCompanyIDs(req)
  // Payload replaces `req.context` while the lookup starts, so the context is read again here.
  const context: SearchRequestContext = req.context
  context.publicCompanyIDs = loading
  return loading
}

const publicCompanySearchFilter = async (req: PayloadRequest): Promise<Where> => ({
  and: [
    { 'doc.relationTo': { equals: 'companies' } },
    { 'doc.value': { in: await getPublicCompanyIDs(req) } },
  ],
})

/** Convert the GraphQL relationship input into Payload operators before validation. */
export const normalizeSearchWhere = async (where: Where, req: PayloadRequest): Promise<Where> => ({
  and: await Promise.all(
    Object.entries(where).map(async ([path, constraint]): Promise<Where> => {
      if (isWhereGroup(path, constraint)) {
        return {
          [path]: await Promise.all(constraint.map((clause) => normalizeSearchWhere(clause, req))),
        }
      }
      if (path !== 'doc') {
        return { [path]: constraint }
      }

      const parsed = searchRelationshipFilterSchema.safeParse(constraint)
      if (!parsed.success) {
        return { [path]: constraint }
      }

      const filter = parsed.data
      return {
        and: [
          ...(filter.relationTo ? [{ 'doc.relationTo': { equals: filter.relationTo } }] : []),
          ...(typeof filter.value === 'string' || typeof filter.value === 'number'
            ? [{ 'doc.value': { equals: filter.value } }]
            : []),
          ...(typeof filter.value === 'object' ? [await publicCompanySearchFilter(req)] : []),
        ],
      }
    }),
  ),
})

/** Pages that hold ranked results, keyed by the `where` the hook hands to the query, until the results come back. */
const rankedPages = new WeakMap<Where, RankedSearchPage>()

/**
 * Ranks every match by relevance and narrows the query to the requested page of that ranking. Ranking must never
 * break a search: on failure the unranked results are returned.
 */
const rankSearchPage = async (
  where: Where,
  query: string,
  paging: { limit?: number; page?: number; pagination?: boolean; sort?: Sort },
  req: PayloadRequest,
): Promise<Where> => {
  try {
    const matches = await req.payload.db.find<Search>({
      collection: 'search',
      limit: 0,
      pagination: false,
      req,
      select: { keywords: true, title: true },
      sort: paging.sort,
      where,
    })
    const ids = rankSearchDocs(matches.docs, query).map((doc) => String(doc.id))
    const limit = paging.pagination === false ? 0 : (paging.limit ?? SEARCH_DEFAULT_PAGE_SIZE)
    const ranked = sliceRankedPage(ids, paging.page ?? 1, limit)
    if (ranked.ids.length === 0) {
      return where
    }
    const pageWhere: Where = { id: { in: ranked.ids } }
    rankedPages.set(pageWhere, ranked)
    return pageWhere
  } catch (error) {
    req.payload.logger.error({ err: error, msg: 'Search ranking failed; returning unranked results.' })
    return where
  }
}

export const normalizeSearchQuery: CollectionBeforeOperationHook = async ({
  args,
  operation,
  req,
}) => {
  if (operation !== 'read' || !('where' in args)) {
    return args
  }
  if (args.where) {
    assertSearchWhereSize(args.where)
  }
  const activeWhere = activeListingWhere(new Date())
  const where: Where = args.where ? { and: [await normalizeSearchWhere(args.where, req), activeWhere] } : activeWhere
  const rewritten = rewriteSearchWhere(where)
  args.where = rewritten.where
  if (rewritten.query !== undefined && 'page' in args) {
    const pageWhere = await rankSearchPage(rewritten.where, rewritten.query, args, req)
    if (pageWhere !== rewritten.where) {
      args.where = pageWhere
      args.page = 1
    }
  }
  return args
}

/** Puts a ranked page back in rank order, with the paging of the whole ranked list. */
export const applySearchRanking: CollectionAfterOperationHook = (hook) => {
  if (hook.operation !== 'find' || !hook.args.where) {
    return hook.result
  }
  const ranked = rankedPages.get(hook.args.where)
  return ranked ? applyRankedPage(hook.result, ranked) : hook.result
}
