import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-mongodb'
import type { Document, Filter, ObjectId } from 'mongodb'

import { pickAvailableTribeSlug, slugifyTribeName } from '@/tribes/slug'

const LOG_PREFIX = '[migration:backfill_tribe_slugs]'

type TribeSlugDoc = {
  _id: ObjectId | string
  createdAt?: Date | string | null
  name?: string | null
  slug?: string | null
}

const getTribesCollection = (payload: MigrateUpArgs['payload']) => {
  const tribesCollection = payload.db.collections.identities?.collection

  if (!tribesCollection) {
    throw new Error(`${LOG_PREFIX} identities collection is not available in Mongo adapter.`)
  }

  return tribesCollection
}

const getCreatedAtTime = (doc: TribeSlugDoc) => {
  const time = doc.createdAt ? new Date(doc.createdAt).getTime() : Number.NaN
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time
}

/** Writes straight to Mongo so tribe update hooks (notifications, ranking) do not fire for a URL backfill. */
export const up = async ({ payload, session }: MigrateUpArgs) => {
  const tribesCollection = getTribesCollection(payload)
  const docs = (await tribesCollection
    .find({}, { projection: { _id: 1, createdAt: 1, name: 1, slug: 1 }, session })
    .toArray()) as TribeSlugDoc[]
  const taken = new Set(docs.flatMap((doc) => (doc.slug ? [doc.slug] : [])))
  // The oldest tribe keeps the plain name, so an established tribe is not pushed to a "-2" slug by a newer namesake.
  const missing = docs
    .filter((doc) => !doc.slug)
    .sort(
      (left, right) =>
        getCreatedAtTime(left) - getCreatedAtTime(right) ||
        String(left._id).localeCompare(String(right._id), 'en'),
    )
  const updates = missing.map((doc) => {
    const slug = pickAvailableTribeSlug(slugifyTribeName(doc.name), (candidate) => taken.has(candidate))
    taken.add(slug)
    return { _id: doc._id, slug }
  })

  if (updates.length) {
    await tribesCollection.bulkWrite(
      updates.map((update) => ({
        updateOne: {
          // Tribe IDs are strings since the legacy ID migration; older rows may still hold ObjectIds.
          filter: { _id: update._id } as Filter<Document>,
          update: { $set: { slug: update.slug } },
        },
      })),
      { session },
    )
  }

  payload.logger.info(`${LOG_PREFIX} Gave ${updates.length} of ${docs.length} tribes a slug.`)
}

/** Slugs typed by editors cannot be told apart from backfilled ones, so rolling back keeps them. */
export const down = async ({ payload }: MigrateDownArgs) => {
  payload.logger.info(`${LOG_PREFIX} Nothing to roll back; tribe slugs are kept.`)
}
