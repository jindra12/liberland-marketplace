import type { CollectionAfterChangeHook, CollectionAfterDeleteHook, PayloadRequest } from 'payload'
import pRetry from 'p-retry'

import { getLikeTargetID } from '@/likes/utils'
import type { Post, PostLike } from '@/payload-types'

import { calculateHotScore } from './utils'

/** Like counts change through `$inc` without collection hooks, so the stored hot score is refreshed here. */
const syncPostHotScore = async ({
  postID,
  req,
}: {
  postID: string
  req: PayloadRequest
}): Promise<void> => {
  await pRetry(
    async () => {
      const post = await req.payload.db.findOne<Post>({
        collection: 'posts',
        req,
        where: {
          id: {
            equals: postID,
          },
        },
      })

      if (!post) {
        return
      }

      const updated = await req.payload.db.updateOne({
        collection: 'posts',
        data: {
          hotScore: calculateHotScore(post),
        },
        where: {
          and: [
            { id: { equals: postID } },
            ...Object.entries({
              likeCount: post.likeCount,
              publishedAt: post.publishedAt,
              createdAt: post.createdAt,
            }).map(([field, value]) =>
              value === undefined ? { [field]: { exists: false } } : { [field]: { equals: value } },
            ),
          ],
        },
        req,
      })
      if (!updated) {
        throw new Error(
          'Post ranking changed during synchronization; retrying with the current values.',
        )
      }
    },
    { retries: 8, minTimeout: 5, maxTimeout: 100 },
  )
}

/** An editorial save must not leave the score calculated from an older like-count snapshot. */
export const syncPostHotScoreAfterPostChange: CollectionAfterChangeHook<Post> = async ({
  doc,
  req,
}) => {
  await syncPostHotScore({ postID: doc.id, req })
  return doc
}

export const syncPostHotScoreAfterLikeChange: CollectionAfterChangeHook<PostLike> = async ({
  doc,
  operation,
  req,
}) => {
  const postID = getLikeTargetID(doc.targetID)

  if (operation === 'create' && postID) {
    await syncPostHotScore({ postID, req })
  }

  return doc
}

export const syncPostHotScoreAfterLikeDelete: CollectionAfterDeleteHook<PostLike> = async ({
  doc,
  req,
}) => {
  const postID = getLikeTargetID(doc.targetID)

  if (postID) {
    await syncPostHotScore({ postID, req })
  }

  return doc
}
