import type { CollectionBeforeChangeHook } from 'payload'

import type { Post } from '@/payload-types'
import { calculateHotScore } from '@/ranking/utils'

/**
 * Collection hooks run before the publishedAt field hook stamps the publish time,
 * so a post being published right now is scored as published now.
 */
export const computeHotScore: CollectionBeforeChangeHook<Post> = ({ data, originalDoc }) => {
  const publishedAt =
    data.publishedAt ?? originalDoc?.publishedAt ?? (data._status === 'published' ? new Date() : null)

  return {
    ...data,
    hotScore: calculateHotScore({
      createdAt: originalDoc?.createdAt ?? data.createdAt,
      likeCount: originalDoc?.likeCount ?? data.likeCount,
      publishedAt,
    }),
  }
}
