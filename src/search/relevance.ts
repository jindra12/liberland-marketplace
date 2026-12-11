import type { PaginatedDocs, Where } from 'payload'
import { z } from 'zod'

import {
  SEARCH_DESCRIPTION_TERM_WEIGHT,
  SEARCH_EXACT_WORD_BONUS,
  SEARCH_TITLE_EXACT_BONUS,
  SEARCH_TITLE_PHRASE_BONUS,
  SEARCH_TITLE_TERM_WEIGHT,
} from './constants'
import { parseSearchQuery, splitSearchWords, toSearchStem } from './keywords'
import type { ParsedSearchQuery, RankableSearchDoc, RankedSearchPage, SearchQueryTerm } from './types'

/** The text search every client sends: `title: { contains: "…" }`, or `like` from the admin list. */
const titleSearchSchema = z.union([
  z.object({ contains: z.string() }).strict(),
  z.object({ like: z.string() }).strict(),
])

const readTitleSearch = (constraint: unknown): string | undefined => {
  const parsed = titleSearchSchema.safeParse(constraint)
  if (!parsed.success) {
    return undefined
  }
  return 'contains' in parsed.data ? parsed.data.contains : parsed.data.like
}

/** Each word must appear: anywhere in the title as before, or at the start of a word in the indexed texts. */
const buildTermWhere = (term: SearchQueryTerm): Where => {
  const inTitle: Where = { title: { contains: term.word } }
  const inKeywords: Where = { keywords: { contains: ` ${term.stem}` } }
  return { or: [inTitle, inKeywords] }
}

const buildTermsWhere = (terms: SearchQueryTerm[]): Where => ({ and: terms.map(buildTermWhere) })

type RewrittenSearchWhere = {
  where: Where
  /** The first text search found, which the results are ranked by. */
  query?: string
}

const rewriteClauses = (where: Where, skipKey?: string): RewrittenSearchWhere =>
  Object.entries(where).reduce<RewrittenSearchWhere>(
    (rewritten, [key, value]) => {
      if (key === skipKey) {
        return rewritten
      }
      if (!['and', 'or'].includes(key.toLowerCase()) || !Array.isArray(value)) {
        return { ...rewritten, where: { ...rewritten.where, [key]: value } }
      }
      const clauses = value.map(rewriteSearchWhere)
      return {
        where: { ...rewritten.where, [key]: clauses.map((clause) => clause.where) },
        query: rewritten.query ?? clauses.find((clause) => clause.query !== undefined)?.query,
      }
    },
    { where: {} },
  )

/**
 * Replaces the whole-phrase title search with a word-by-word search of titles, descriptions and categories, so
 * "property management" finds "Rental Management", whose description speaks of rental properties.
 */
export const rewriteSearchWhere = (where: Where): RewrittenSearchWhere => {
  const query = readTitleSearch(where.title)
  const terms = query === undefined ? [] : parseSearchQuery(query).terms
  if (query === undefined || terms.length === 0) {
    return rewriteClauses(where)
  }
  const rest = rewriteClauses(where, 'title')
  const termsWhere = buildTermsWhere(terms)
  return {
    where: Object.keys(rest.where).length > 0 ? { and: [rest.where, termsWhere] } : termsWhere,
    query,
  }
}

type ScoredTexts = {
  keywords: string
  titleStems: string[]
  titleText: string
}

const scoreTerm = (term: SearchQueryTerm, texts: ScoredTexts) => {
  if (texts.titleStems.includes(term.stem)) {
    return SEARCH_TITLE_TERM_WEIGHT + SEARCH_EXACT_WORD_BONUS
  }
  if (
    texts.titleStems.some((titleStem) => titleStem.startsWith(term.stem)) ||
    texts.titleText.includes(term.word)
  ) {
    return SEARCH_TITLE_TERM_WEIGHT
  }
  return texts.keywords.includes(` ${term.stem} `)
    ? SEARCH_DESCRIPTION_TERM_WEIGHT + SEARCH_EXACT_WORD_BONUS
    : SEARCH_DESCRIPTION_TERM_WEIGHT
}

/**
 * Every result already holds every word; the score says how much of it the title holds, and how much of it is whole
 * words rather than longer words that start with the search.
 */
export const scoreSearchDoc = (doc: RankableSearchDoc, query: ParsedSearchQuery): number => {
  const titleWords = splitSearchWords(doc.title ?? '')
  const texts: ScoredTexts = {
    keywords: doc.keywords ?? '',
    titleStems: titleWords.map(toSearchStem),
    titleText: titleWords.join(' '),
  }
  const titleText = texts.titleText
  const termScore = query.terms.reduce((score, term) => score + scoreTerm(term, texts), 0)
  const hasPhrase = query.phrase.length > 0 && ` ${titleText} `.includes(` ${query.phrase} `)
  const phraseBonus = hasPhrase ? SEARCH_TITLE_PHRASE_BONUS : 0
  const exactBonus = hasPhrase && titleText === query.phrase ? SEARCH_TITLE_EXACT_BONUS : 0
  return termScore + phraseBonus + exactBonus
}

/** Highest score first; equal scores keep the order the query asked for. */
export const rankSearchDocs = <TDoc extends RankableSearchDoc>(
  docs: TDoc[],
  query: string,
): TDoc[] => {
  const parsed = parseSearchQuery(query)
  return docs
    .map((doc, index) => ({ doc, index, score: scoreSearchDoc(doc, parsed) }))
    .sort((first, second) => second.score - first.score || first.index - second.index)
    .map((entry) => entry.doc)
}

/** The ranked page: `limit` 0 means every result on one page. */
export const sliceRankedPage = (
  ids: string[],
  page: number,
  limit: number,
): RankedSearchPage => ({
  ids: limit > 0 ? ids.slice((page - 1) * limit, page * limit) : ids,
  limit,
  page,
  totalDocs: ids.length,
})

/** Puts a page's documents in rank order and reports the paging of the whole ranked list. */
const readDocId = (doc: unknown): string =>
  typeof doc === 'object' &&
  doc !== null &&
  'id' in doc &&
  (typeof doc.id === 'string' || typeof doc.id === 'number')
    ? String(doc.id)
    : ''

export const applyRankedPage = <TDoc>(
  result: PaginatedDocs<TDoc>,
  ranked: RankedSearchPage,
): PaginatedDocs<TDoc> => {
  const positions = new Map(ranked.ids.map((id, index) => [id, index]))
  const position = (doc: TDoc) => positions.get(readDocId(doc)) ?? ranked.ids.length
  const totalPages = ranked.limit > 0 ? Math.max(1, Math.ceil(ranked.totalDocs / ranked.limit)) : 1
  const hasNextPage = ranked.page < totalPages
  const hasPrevPage = ranked.page > 1
  return {
    ...result,
    docs: [...result.docs].sort((first, second) => position(first) - position(second)),
    hasNextPage,
    hasPrevPage,
    limit: ranked.limit,
    nextPage: hasNextPage ? ranked.page + 1 : null,
    page: ranked.page,
    pagingCounter: ranked.limit > 0 ? (ranked.page - 1) * ranked.limit + 1 : 1,
    prevPage: hasPrevPage ? ranked.page - 1 : null,
    totalDocs: ranked.totalDocs,
    totalPages,
  }
}
