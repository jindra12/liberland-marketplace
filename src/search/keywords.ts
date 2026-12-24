import { stem } from 'porter2'

import {
  SEARCH_KEYWORDS_MAX_LENGTH,
  SEARCH_MAX_TERMS,
  SEARCH_MIN_WORD_LENGTH,
  SEARCH_STOPWORDS,
  SEARCH_TEXT_MAX_LENGTH,
} from './constants'
import type { ParsedSearchQuery } from './types'

/** porter2 is an English stemmer; other words are matched as typed. */
const ENGLISH_WORD = /^[a-z]+$/

const URL_PATTERN = /https?:\/\/\S+/g

/** Lowercase words of any script, without links: "Atlas 64 — House Yacht" gives atlas, 64, house, yacht. */
export const splitSearchWords = (text: string): string[] =>
  text.normalize('NFKC').toLowerCase().replace(URL_PATTERN, ' ').match(/[\p{L}\p{N}]+/gu) ?? []

/** "properties" and "property" both give "properti"; "management", "manager" and "manage" give "manag". */
export const toSearchStem = (word: string): string => (ENGLISH_WORD.test(word) ? stem(word) : word)

const isMeaningful = (word: string) =>
  word.length >= SEARCH_MIN_WORD_LENGTH && !SEARCH_STOPWORDS.has(word)

/**
 * Every distinct stem of a listing's texts, with a space at both ends: a query stem then matches the start of a
 * word with `contains: " <stem>"`, so "rent" finds "rental" but "tea" does not find "steam".
 */
export const buildSearchKeywords = (texts: Array<string | null | undefined>): string => {
  const stems = [
    ...new Set(
      texts
        .flatMap((text) => (text ? splitSearchWords(text) : []))
        .filter(isMeaningful)
        .map(toSearchStem),
    ),
  ]
  const joined = stems.join(' ').slice(0, SEARCH_KEYWORDS_MAX_LENGTH - 2)
  return joined ? ` ${joined} ` : ''
}

const LAST_WORD = /[\p{L}\p{N}]+$/u

/** The start of an overlong search, without the word the cut went through. */
const limitSearchText = (query: string): string => {
  if (query.length <= SEARCH_TEXT_MAX_LENGTH) {
    return query
  }
  const start = query.slice(0, SEARCH_TEXT_MAX_LENGTH)
  return start.replace(LAST_WORD, '') || start
}

/**
 * The words a search must match, each once. Filler and request words drop out unless nothing else is left, so
 * "a company to manage my rental property" needs "manage", "rental" and "property".
 */
export const parseSearchQuery = (query: string): ParsedSearchQuery => {
  const words = splitSearchWords(limitSearchText(query))
  const meaningful = words.filter(isMeaningful)
  const chosen = meaningful.length > 0 ? meaningful : words
  const wordByStem = chosen.reduce((unique, word) => {
    const wordStem = toSearchStem(word)
    return unique.has(wordStem) ? unique : unique.set(wordStem, word)
  }, new Map<string, string>())
  const terms = [...wordByStem].slice(0, SEARCH_MAX_TERMS).map(([wordStem, word]) => ({ stem: wordStem, word }))
  return { phrase: words.join(' '), terms }
}
