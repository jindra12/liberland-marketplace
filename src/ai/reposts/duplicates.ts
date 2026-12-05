import type { Payload, PayloadRequest } from 'payload'

import {
  AI_REPOST_DUPLICATE_SCAN_LIMIT,
  AI_REPOST_DUPLICATE_WINDOW_MS,
  AI_REPOST_TITLE_MIN_KEYWORDS,
  AI_REPOST_TITLE_SIMILARITY_THRESHOLD,
  AI_REPOST_TITLE_STOPWORDS,
} from './constants'

/** Folds common English inflections together, so "partners" and "partnership" compare equal. */
const stemKeyword = (word: string): string => {
  let stem = word

  if (stem.length > 6 && stem.endsWith('ship')) {
    stem = stem.slice(0, -4)
  } else if (stem.length > 4 && stem.endsWith('ies')) {
    stem = `${stem.slice(0, -3)}y`
  } else if (stem.length > 5 && stem.endsWith('ing')) {
    stem = stem.slice(0, -3)
  } else if (stem.length > 4 && stem.endsWith('ed')) {
    stem = stem.slice(0, -2)
  } else if (stem.length > 3 && stem.endsWith('s') && !stem.endsWith('ss')) {
    stem = stem.slice(0, -1)
  }

  if (stem.length > 4 && stem.endsWith('e')) {
    stem = stem.slice(0, -1)
  }

  return stem
}

const splitWords = (value: string): string[] => {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1)
}

const STOPWORD_STEMS = new Set(AI_REPOST_TITLE_STOPWORDS.map(stemKeyword))

/** The words of a title that identify its story: no filler, no press-release verbs, no company name. */
export const getTitleKeywords = (title: string, companyName = ''): Set<string> => {
  const companyStems = new Set(splitWords(companyName).map(stemKeyword))

  return new Set(
    splitWords(title)
      .map(stemKeyword)
      .filter((stem) => !STOPWORD_STEMS.has(stem) && !companyStems.has(stem)),
  )
}

export const areKeywordSetsSimilar = (left: Set<string>, right: Set<string>): boolean => {
  const smaller = left.size <= right.size ? left : right
  const larger = smaller === left ? right : left

  if (smaller.size === 0) {
    return false
  }

  const shared = [...smaller].filter((keyword) => larger.has(keyword)).length

  if (smaller.size < AI_REPOST_TITLE_MIN_KEYWORDS) {
    return shared === smaller.size && smaller.size === larger.size
  }

  return shared / smaller.size >= AI_REPOST_TITLE_SIMILARITY_THRESHOLD
}

export const isSameStoryTitle = ({
  companyName,
  left,
  right,
}: {
  companyName: string
  left: string
  right: string
}): boolean => {
  return areKeywordSetsSimilar(getTitleKeywords(left, companyName), getTitleKeywords(right, companyName))
}

/**
 * Finds a recent post of the company that already tells the story in one of the given titles.
 * The same story often comes back under another URL (an article, its listing page, a social post),
 * which the per-URL publication key cannot catch.
 */
export const findRecentSameStoryPost = async ({
  companyID,
  companyName,
  payload,
  req,
  titles,
}: {
  companyID: string
  companyName: string
  payload: Payload
  req: PayloadRequest
  titles: string[]
}): Promise<{ id: string; title: string } | null> => {
  const candidateKeywords = titles
    .filter((title) => title.length > 0)
    .map((title) => getTitleKeywords(title, companyName))

  if (!candidateKeywords.length) {
    return null
  }

  const recent = await payload.find({
    collection: 'posts',
    depth: 0,
    limit: AI_REPOST_DUPLICATE_SCAN_LIMIT,
    overrideAccess: true,
    pagination: false,
    req,
    select: { title: true },
    sort: '-createdAt',
    where: {
      and: [
        { company: { equals: companyID } },
        {
          createdAt: {
            greater_than: new Date(Date.now() - AI_REPOST_DUPLICATE_WINDOW_MS).toISOString(),
          },
        },
      ],
    },
  })

  const match = recent.docs.find((post) => {
    if (typeof post.title !== 'string') {
      return false
    }

    const postKeywords = getTitleKeywords(post.title, companyName)

    return candidateKeywords.some((keywords) => areKeywordSetsSimilar(keywords, postKeywords))
  })

  return match && typeof match.title === 'string' ? { id: String(match.id), title: match.title } : null
}
