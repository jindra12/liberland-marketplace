import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-mongodb'
import type { ObjectId } from 'mongodb'

import { calculateHotScore } from '@/ranking/utils'

type PostRankingDoc = {
  _id: ObjectId
  createdAt?: Date | string | null
  likeCount?: number | null
  publishedAt?: Date | string | null
}

const getPostsCollection = (payload: MigrateUpArgs['payload']) => {
  const postsCollection = payload.db.collections.posts?.collection

  if (!postsCollection) {
    throw new Error('posts collection is not available in Mongo adapter.')
  }

  return postsCollection
}

export const up = async ({ payload, session }: MigrateUpArgs) => {
  const postsCollection = getPostsCollection(payload)
  const docs = (await postsCollection
    .find(
      {},
      {
        projection: {
          _id: 1,
          createdAt: 1,
          likeCount: 1,
          publishedAt: 1,
        },
        session,
      },
    )
    .toArray()) as PostRankingDoc[]

  if (docs.length) {
    await postsCollection.bulkWrite(
      docs.map((doc) => ({
        updateOne: {
          filter: { _id: doc._id },
          update: { $set: { hotScore: calculateHotScore(doc) } },
        },
      })),
      { session },
    )
  }

  payload.logger.info(`[migration:backfill_post_hot_score] Scored ${docs.length} posts.`)
}

export const down = async ({ payload, session }: MigrateDownArgs) => {
  await getPostsCollection(payload).updateMany({}, { $unset: { hotScore: '' } }, { session })
}
