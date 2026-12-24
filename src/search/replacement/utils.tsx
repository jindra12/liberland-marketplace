import { randomUUID } from 'node:crypto'
import { Types } from 'mongoose'
import type { PayloadRequest } from 'payload'
import type { Search } from '@/payload-types'
import { toStringID } from '@/utilities/toStringID'
import type { SearchIndexedCollectionSlug, SearchReindexDoc } from '../types'

/** An id in the form Payload stores it in a relationship: later updates and deletions look entries up by that form. */
const toStoredID = (req: PayloadRequest, collection: Search['doc']['relationTo'], id: string) =>
  req.payload.collections[collection].customIDType ? id : new Types.ObjectId(id)

const toStoredRelation = (req: PayloadRequest, { relationTo, value }: Search['doc']) => ({
  relationTo,
  value: toStoredID(req, relationTo, toStringID(value) ?? ''),
})

/** Take the entries of these records out of the live index. */
export const removeSearchEntries = async (
  req: PayloadRequest,
  collection: SearchIndexedCollectionSlug,
  ids: string[],
): Promise<void> => {
  await req.payload.db.collections.search.deleteMany({
    'doc.relationTo': collection,
    'doc.value': { $in: ids.map((id) => toStoredID(req, collection, id)) },
  })
}

/** Build privately and publish with MongoDB's atomic same-database collection rename. */
export const replaceSearchIndex = async (req: PayloadRequest, docs: SearchReindexDoc[]) => {
  const connection = req.payload.db.connection
  const current = req.payload.db.collections.search
  const name = `search_rebuild_${randomUUID().replaceAll('-', '')}`
  const schema = current.schema.clone()
  // Lifecycle is explicit: background auto-creation could recreate a stage after cleanup.
  schema.set('autoCreate', false)
  schema.set('autoIndex', false)
  const staging = connection.model<Search>(name, schema, name)
  try {
    await staging.createCollection()
    await staging.createIndexes()
    if (docs.length) {
      await staging.insertMany(
        docs.map((entry) => ({
          ...entry,
          doc: toStoredRelation(req, entry.doc),
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
      )
    }
    await staging.collection.rename(current.collection.name, { dropTarget: true })
  } finally {
    try {
      await connection.dropCollection(name)
    } catch (error) {
      // A successful rename has already removed the staging namespace.
      if (!(error instanceof Error && 'code' in error && error.code === 26)) {
        throw error
      }
    } finally {
      connection.deleteModel(name)
    }
  }
}
