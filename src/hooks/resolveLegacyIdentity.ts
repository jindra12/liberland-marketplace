import { transform } from '@payloadcms/db-mongodb/internal'
import type { MongooseAdapter } from '@payloadcms/db-mongodb'
import { ObjectId, type Document, type Filter } from 'mongodb'
import { afterReadTraverseFields } from 'payload'
import type {
  CollectionAfterOperationHook,
  CollectionBeforeOperationHook,
  JsonObject,
  PayloadRequest,
  PopulateType,
  SanitizedCollectionConfig,
  SelectType,
  Where,
} from 'payload'
import { getSelectMode } from 'payload/shared'
import {
  LEGACY_IDENTITY_BATCH_LIMIT,
  LEGACY_IDENTITY_CUTOFF_TTL_MS,
} from '@/security/constants'

type IdentityRecord = Document & { _id: string | ObjectId }

type LegacyReadArgs = {
  currentDepth?: number
  depth?: number
  draft?: boolean
  populate?: PopulateType
  select?: SelectType
  showHiddenFields?: boolean
  where?: Where
}

const getIdentityRecords = (req: PayloadRequest) => {
  const adapter = req.payload.db as MongooseAdapter
  const model = adapter.collections.identities
  return {
    adapter,
    model,
    records: adapter.connection.db!.collection<IdentityRecord>(model.collection.name),
  }
}

const newestLegacyIDs = new WeakMap<
  MongooseAdapter,
  { expiresAt: number; id: Promise<null | string> }
>()

const readNewestLegacyID = async (req: PayloadRequest): Promise<null | string> => {
  const [newest] = await getIdentityRecords(req)
    .records.find(
      { _id: { $type: 'objectId' } },
      { limit: 1, projection: { _id: 1 }, sort: { _id: -1 } },
    )
    .toArray()
  return newest ? String(newest._id) : null
}

/**
 * New tribes get hex IDs from fresh ObjectIds, so they sort after every stored BSON ObjectId.
 * Only IDs at or below the newest legacy row can need the fallback. Payload never writes legacy
 * rows, so the bound is reused briefly instead of probing Mongo on every lookup.
 */
const getNewestLegacyID = async (req: PayloadRequest): Promise<null | string> => {
  const { adapter } = getIdentityRecords(req)
  const cached = newestLegacyIDs.get(adapter)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.id
  }
  const id = readNewestLegacyID(req)
  newestLegacyIDs.set(adapter, { expiresAt: Date.now() + LEGACY_IDENTITY_CUTOFF_TTL_MS, id })
  try {
    return await id
  } catch (error) {
    newestLegacyIDs.delete(adapter)
    throw error
  }
}

/** Unique ObjectId-shaped IDs, in request order, that could still name a legacy row. */
const filterLegacyCandidates = async (req: PayloadRequest, ids: string[]): Promise<string[]> => {
  const hexIDs = [...new Set(ids.filter((id) => ObjectId.isValid(id)))]
  if (!hexIDs.length) {
    return []
  }
  const newest = await getNewestLegacyID(req)
  return newest === null ? [] : hexIDs.filter((id) => id.toLowerCase() <= newest)
}

/** Raw reads bypass Payload's query, so collection read access must constrain them here. */
const buildLegacyFilter = async ({
  collection,
  id,
  ids,
  overrideAccess,
  req,
}: {
  collection: SanitizedCollectionConfig
  id?: string
  ids: string[]
  overrideAccess?: boolean
  req: PayloadRequest
}): Promise<Filter<IdentityRecord> | null> => {
  const access = overrideAccess ? true : await collection.access.read({ id, req })
  if (!access) {
    return null
  }
  const constraints =
    typeof access === 'object'
      ? await getIdentityRecords(req).model.buildQuery({
          payload: req.payload,
          where: access,
          ...(req.locale ? { locale: req.locale } : {}),
        })
      : {}
  return { $and: [{ _id: { $in: ids.map((legacyID) => new ObjectId(legacyID)) } }, constraints] }
}

/** Read old BSON ObjectIds without migrating them or changing newer shared string IDs. */
export const resolveLegacyIdentityByMongoID: CollectionBeforeOperationHook<'identities'> = async ({
  args,
  collection,
  operation,
  overrideAccess,
  req,
}) => {
  if (operation !== 'read' || !('id' in args) || typeof args.id !== 'string' || args.data) {
    return
  }
  const [id] = await filterLegacyCandidates(req, [args.id])
  if (!id) {
    return
  }
  const legacy = await buildLegacyFilter({ collection, id, ids: [id], overrideAccess, req })
  if (!legacy) {
    return
  }

  const { adapter, records } = getIdentityRecords(req)
  // One round trip; a string-keyed row with the same text always wins over the legacy row.
  const rows = await records
    .find({ $or: [{ _id: id }, legacy] })
    .limit(2)
    .toArray()
  const [document] = rows
  if (!document || rows.some((row) => typeof row._id === 'string')) {
    return
  }

  // args.data still passes through Payload's field hooks, access and population.
  transform({ adapter, data: document, fields: collection.fields, operation: 'read' })
  args.data = document
}

/** Payload's relationship loader asks for exactly `where: { id: { in: [...] } }`. */
const getRelationshipBatchIDs = (where?: Where): null | string[] => {
  const filter = where?.id
  if (!where || Object.keys(where).length !== 1 || !filter || Array.isArray(filter)) {
    return null
  }
  if (Object.keys(filter).length !== 1 || !Array.isArray(filter.in)) {
    return null
  }
  return filter.in.filter((id): id is string => typeof id === 'string')
}

/** Field hooks may queue more work while they run, so drain both queues until they stay empty. */
const drainReadPromises = async (
  fieldPromises: Promise<void>[],
  populationPromises: Promise<void>[],
  iteration = 0,
): Promise<void> => {
  if (!fieldPromises.length && !populationPromises.length) {
    return
  }
  if (iteration >= 100) {
    throw new Error('Infinite afterRead promise loop detected while reading legacy tribes.')
  }
  const fields = fieldPromises.splice(0, fieldPromises.length)
  const populations = populationPromises.splice(0, populationPromises.length)
  await Promise.all(fields)
  await Promise.all(populations)
  await drainReadPromises(fieldPromises, populationPromises, iteration + 1)
}

/** Mirrors findOperation's per-document read pipeline for rows its own query cannot match. */
const readLegacyDocument = async ({
  args,
  collection,
  doc,
  overrideAccess,
  req,
}: {
  args: LegacyReadArgs
  collection: SanitizedCollectionConfig
  doc: JsonObject
  overrideAccess: boolean
  req: PayloadRequest
}): Promise<JsonObject> => {
  const query = args.where ?? {}
  const beforeRead = await (collection.hooks?.beforeRead ?? []).reduce<Promise<JsonObject>>(
    async (pending, hook) => {
      const current = await pending
      return (
        (await hook({ collection, context: req.context, doc: current, overrideAccess, query, req })) ||
        current
      )
    },
    Promise.resolve(doc),
  )

  const fieldPromises: Promise<void>[] = []
  const populationPromises: Promise<void>[] = []
  afterReadTraverseFields({
    collection,
    context: req.context,
    currentDepth: args.currentDepth || 1,
    depth: Math.min(args.depth ?? req.payload.config.defaultDepth, req.payload.config.maxDepth),
    doc: beforeRead,
    draft: Boolean(args.draft),
    fallbackLocale: req.fallbackLocale ?? null,
    fieldDepth: 0,
    fieldPromises,
    fields: collection.fields,
    findMany: true,
    flattenLocales: true,
    global: null,
    locale: req.locale ?? null,
    overrideAccess,
    parentIndexPath: '',
    parentIsLocalized: false,
    parentPath: '',
    parentSchemaPath: '',
    populate: args.populate,
    populationPromises,
    req,
    select: args.select,
    selectMode: args.select ? getSelectMode(args.select) : undefined,
    showHiddenFields: Boolean(args.showHiddenFields),
    siblingDoc: beforeRead,
  })
  await drainReadPromises(fieldPromises, populationPromises)

  return (collection.hooks?.afterRead ?? []).reduce<Promise<JsonObject>>(
    async (pending, hook) => {
      const current = await pending
      return (
        (await hook({
          collection,
          context: req.context,
          doc: current,
          findMany: true,
          overrideAccess,
          query,
          req,
        })) || current
      )
    },
    Promise.resolve(beforeRead),
  )
}

/**
 * Relationship batches go through one unpaginated find. Legacy rows missing from its result are
 * fetched with a single bounded `$in` read instead of one findByID per requested ID.
 */
export const populateLegacyIdentities: CollectionAfterOperationHook<'identities'> = async ({
  args,
  collection,
  operation,
  overrideAccess,
  req,
  result,
}) => {
  if (operation !== 'find' || args.pagination !== false) {
    return result
  }
  const requested = getRelationshipBatchIDs(args.where)
  if (!requested) {
    return result
  }

  const found = new Set(result.docs.map((doc) => doc.id))
  const room = args.limit ? Math.max(args.limit - result.docs.length, 0) : Infinity
  const ids = (
    await filterLegacyCandidates(
      req,
      requested.filter((id) => !found.has(id)),
    )
  ).slice(0, Math.min(room, LEGACY_IDENTITY_BATCH_LIMIT))
  if (!ids.length) {
    return result
  }
  const legacy = await buildLegacyFilter({ collection, ids, overrideAccess, req })
  if (!legacy) {
    return result
  }

  const { adapter, records } = getIdentityRecords(req)
  const rows = await records.find({ $or: [{ _id: { $in: ids } }, legacy] }).toArray()
  // As in findByID, a string-keyed row with the same text shadows the legacy row.
  const shadowed = new Set(rows.flatMap((row) => (typeof row._id === 'string' ? [row._id] : [])))
  const legacyRows = rows.filter(
    (row) => typeof row._id !== 'string' && !shadowed.has(String(row._id)),
  )
  if (!legacyRows.length) {
    return result
  }

  transform({ adapter, data: legacyRows, fields: collection.fields, operation: 'read' })
  const legacyDocs = await Promise.all(
    legacyRows.map((doc) =>
      readLegacyDocument({
        args,
        collection,
        doc,
        overrideAccess: Boolean(overrideAccess),
        req,
      }),
    ),
  )
  const docs = [...result.docs, ...legacyDocs]
  return { ...result, docs, totalDocs: docs.length }
}
