import { transform } from '@payloadcms/db-mongodb/internal'
import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import { ObjectId, type Document } from 'mongodb'
import { findByIDOperation } from 'payload'
import type { CollectionAfterOperationHook, CollectionBeforeOperationHook } from 'payload'
import type { Config } from '@/payload-types'

/** Read old BSON ObjectIds without migrating them or changing newer shared string IDs. */
export const resolveLegacyIdentityByMongoID: CollectionBeforeOperationHook<'identities'> = async ({
  args,
  collection,
  operation,
  overrideAccess,
  req,
}) => {
  if (operation !== 'read' || !('id' in args) || typeof args.id !== 'string') {
    return
  }
  if (args.data || !ObjectId.isValid(args.id)) {
    return
  }

  const adapter = req.payload.db as MongooseAdapter
  const model = adapter.collections.identities
  const records = adapter.connection.db!.collection<Document & { _id: string | ObjectId }>(
    model.collection.name,
  )
  const current = await records.findOne({ _id: args.id }, { projection: { _id: 1 } })
  if (current) {
    return
  }

  // args.data still passes through Payload's field hooks, but row access must constrain this raw read.
  const access = overrideAccess ? true : await collection.access.read({ id: args.id, req })
  if (!access) {
    return
  }
  const constraints =
    typeof access === 'object'
      ? await model.buildQuery({
          payload: req.payload,
          where: access,
          ...(req.locale ? { locale: req.locale } : {}),
        })
      : {}
  const document = await records.findOne({
    $and: [{ _id: new ObjectId(args.id) }, constraints],
  })
  if (!document) {
    return
  }

  transform({ adapter, data: document, fields: collection.fields, operation: 'read' })
  args.data = document
}

/** Payload's relationship loader batches IDs through an unpaginated find instead of findByID. */
export const populateLegacyIdentities: CollectionAfterOperationHook<'identities'> = async ({
  args,
  operation,
  req,
  result,
}) => {
  if (operation !== 'find' || args.pagination !== false || !args.where) {
    return result
  }
  const idFilter = args.where.id
  if (
    Object.keys(args.where).length !== 1 ||
    !idFilter ||
    Array.isArray(idFilter) ||
    !Array.isArray(idFilter.in)
  ) {
    return result
  }

  const missingIds = [
    ...new Set(
      idFilter.in.filter(
        (id): id is string =>
          typeof id === 'string' &&
          ObjectId.isValid(id) &&
          !result.docs.some((doc) => doc.id === id),
      ),
    ),
  ]
  const documents = await Promise.all(
    missingIds.map((id) =>
      findByIDOperation<'identities', true, Config['collectionsSelect']['identities']>({
        ...args,
        id,
        req,
        disableErrors: true,
      }),
    ),
  )
  const docs = [...result.docs, ...documents.filter((document) => document !== null)]
  return { ...result, docs, totalDocs: docs.length }
}
