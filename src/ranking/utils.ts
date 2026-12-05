import { toDate } from '@/hooks/computeContentRanking'

import { HOT_SCORE_HOURS_PER_LIKE_DOUBLING, MS_PER_HOUR } from './constants'

export type HotScoreSource = {
  createdAt?: string | Date | null
  likeCount?: number | null
  publishedAt?: string | Date | null
}

/**
 * Log-scaled likes plus a publish-time term that grows linearly, so newer posts
 * outrank older ones unless the older ones have exponentially more likes.
 * The score never decays, so it can be stored and sorted on in the database.
 */
export const calculateHotScore = (source: HotScoreSource, now: Date = new Date()): number => {
  const publishedAt = toDate(source.publishedAt) ?? toDate(source.createdAt) ?? now
  const likesSignal = Math.log2(1 + Math.max(0, source.likeCount ?? 0))
  const freshnessSignal =
    Math.min(publishedAt.getTime(), now.getTime()) / MS_PER_HOUR / HOT_SCORE_HOURS_PER_LIKE_DOUBLING

  return likesSignal + freshnessSignal
}
