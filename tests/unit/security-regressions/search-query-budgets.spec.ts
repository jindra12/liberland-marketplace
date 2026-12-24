import { describe, expect, it } from 'vitest'

import { SEARCH_MAX_TERMS, SEARCH_TEXT_MAX_LENGTH } from '@/search/constants'
import { parseSearchQuery } from '@/search/keywords'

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
