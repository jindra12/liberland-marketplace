import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-mongodb'
import type { AnyBulkWriteOperation, Document, ObjectId } from 'mongodb'

import { LIKEABLE_COLLECTIONS } from '@/likes/constants'
import {
  NOTIFICATION_SUBSCRIPTIONS_SLUG,
  NOTIFICATION_TARGET_OPTIONS,
  type NotificationTargetCollection,
} from '@/newsletter/constants'
import { calculateHotScore } from '@/ranking/utils'

const LOG_PREFIX = '[migration:recount_content_counters]'

type LikeTotal = {
  _id: string
  count: number
  lastLikeAt: Date
}

type SubscriberTotal = {
  _id: string
  count: number
}

type CounterDoc = Document & {
  _id: ObjectId | string
  createdAt?: Date | string | null
  lastLikeAt?: Date | string | null
  likeCount?: number | null
  publishedAt?: Date | string | null
  subscriberCount?: number | null
}

type MigrationContext = Pick<MigrateUpArgs, 'payload' | 'session'>

const getCollection = (payload: MigrateUpArgs['payload'], slug: string) => {
  const collection = payload.db.collections[slug]?.collection

  if (!collection) {
    throw new Error(`${slug} collection is not available in Mongo adapter.`)
  }

  return collection
}

/** Counter targets include tribes, whose ids are strings, so type the rows by their real id. */
const getCounterCollection = (payload: MigrateUpArgs['payload'], slug: string) => {
  const database = payload.db.connection.db

  if (!database) {
    throw new Error(`${LOG_PREFIX} Mongo connection is not open.`)
  }

  return database.collection<CounterDoc>(getCollection(payload, slug).collectionName)
}

const getTime = (value: Date | string | null | undefined): number | null =>
  value ? new Date(value).getTime() : null

/** Before 2026-12-08 every editorial save of a drafts-enabled document wrote back the counters
 * of its latest version, undoing likes made since then. The like records were kept, so count them. */
const recountLikes = async (
  { payload, session }: MigrationContext,
  config: (typeof LIKEABLE_COLLECTIONS)[number],
): Promise<void> => {
  const totals = await getCollection(payload, config.likeCollectionSlug)
    .aggregate<LikeTotal>(
      [{ $group: { _id: '$targetID', count: { $sum: 1 }, lastLikeAt: { $max: '$createdAt' } } }],
      { session },
    )
    .toArray()
  const totalsByID = new Map(totals.map((total) => [String(total._id), total]))
  const targets = getCounterCollection(payload, config.collectionSlug)
  const docs = await targets
    .find(
      {},
      {
        projection: { _id: 1, createdAt: 1, lastLikeAt: 1, likeCount: 1, publishedAt: 1 },
        session,
      },
    )
    .toArray()
  const updates = docs.flatMap((doc): AnyBulkWriteOperation<CounterDoc>[] => {
    const total = totalsByID.get(String(doc._id))
    const likeCount = total?.count ?? 0
    const lastLikeAt = total?.lastLikeAt ?? null

    if ((doc.likeCount ?? 0) === likeCount && getTime(doc.lastLikeAt) === getTime(lastLikeAt)) {
      return []
    }

    return [
      {
        updateOne: {
          filter: { _id: doc._id },
          update: {
            $set: {
              lastLikeAt,
              likeCount,
              ...(config.collectionSlug === 'posts'
                ? { hotScore: calculateHotScore({ ...doc, likeCount }) }
                : {}),
            },
          },
        },
      },
    ]
  })

  if (updates.length) {
    await targets.bulkWrite(updates, { session })
  }

  payload.logger.info(
    `${LOG_PREFIX} ${config.collectionSlug}: corrected likes on ${updates.length} of ${docs.length} documents.`,
  )
}

/** Subscriber counts were written back from stale versions in the same way. */
const recountSubscribers = async (
  { payload, session }: MigrationContext,
  targetCollection: NotificationTargetCollection,
): Promise<void> => {
  const totals = await getCollection(payload, NOTIFICATION_SUBSCRIPTIONS_SLUG)
    .aggregate<SubscriberTotal>(
      [
        { $match: { targetCollection } },
        { $group: { _id: '$targetID', count: { $sum: 1 } } },
      ],
      { session },
    )
    .toArray()
  const totalsByID = new Map(totals.map((total) => [String(total._id), total.count]))
  const targets = getCounterCollection(payload, targetCollection)
  const docs = await targets
    .find({}, { projection: { _id: 1, subscriberCount: 1 }, session })
    .toArray()
  const updates = docs.flatMap((doc): AnyBulkWriteOperation<CounterDoc>[] => {
    const subscriberCount = totalsByID.get(String(doc._id)) ?? 0

    if ((doc.subscriberCount ?? 0) === subscriberCount) {
      return []
    }

    return [{ updateOne: { filter: { _id: doc._id }, update: { $set: { subscriberCount } } } }]
  })

  if (updates.length) {
    await targets.bulkWrite(updates, { session })
  }

  payload.logger.info(
    `${LOG_PREFIX} ${targetCollection}: corrected subscribers on ${updates.length} of ${docs.length} documents.`,
  )
}

export const up = async (args: MigrateUpArgs) => {
  await LIKEABLE_COLLECTIONS.reduce(async (previous, config) => {
    await previous
    await recountLikes(args, config)
  }, Promise.resolve())

  await NOTIFICATION_TARGET_OPTIONS.reduce(async (previous, option) => {
    await previous
    await recountSubscribers(args, option.value)
  }, Promise.resolve())
}

export const down = async ({ payload }: MigrateDownArgs) => {
  // The overwritten counts are not recoverable and the recount is correct either way.
  payload.logger.info(`${LOG_PREFIX} Nothing to undo.`)
}
