import type { CollectionAfterChangeHook, CollectionAfterDeleteHook, PayloadRequest } from 'payload'

import { getLikeTargetID } from '@/likes/utils'
import type { Post, PostLike } from '@/payload-types'

import { calculateHotScore } from './utils'

/** Like counts change through `$inc` without collection hooks, so the stored hot score is refreshed here. */
const syncPostHotScore = async ({ postID, req }: { postID: string; req: PayloadRequest }): Promise<void> => {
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

  await req.payload.db.updateOne({
    collection: 'posts',
    data: {
      hotScore: calculateHotScore(post),
    },
    id: postID,
    req,
    returning: false,
  })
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

export const syncPostHotScoreAfterLikeDelete: CollectionAfterDeleteHook<PostLike> = async ({ doc, req }) => {
  const postID = getLikeTargetID(doc.targetID)

  if (postID) {
    await syncPostHotScore({ postID, req })
  }

  return doc
}
