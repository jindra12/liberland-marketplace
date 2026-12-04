import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-mongodb'
import { BSON, ObjectId, type AnyBulkWriteOperation, type Document } from 'mongodb'
import { buildVersionCollectionFields, type FlattenedBlock, type FlattenedField } from 'payload'

const LOG_PREFIX = '[migration:migrate_legacy_tribe_ids]'
const TRIBES = 'identities'
/** A legacy row whose string-keyed twin already exists was never readable; keep it aside, not in the tribe list. */
const SHADOWED_TRIBES = 'identities_legacy_shadowed'
const REFERENCE_BATCH_SIZE = 500

type StoredValue =
  | boolean
  | Date
  | null
  | number
  | ObjectId
  | string
  | undefined
  | StoredValue[]
  | { [key: string]: StoredValue }

type TribeRow = Document & { _id: ObjectId | string }

type MigrationContext = Pick<MigrateUpArgs, 'payload' | 'session'>

type ReferenceTarget = {
  collectionName: string
  paths: string[]
}

const getDatabase = (payload: MigrationContext['payload']) => {
  const database = payload.db.connection.db
  if (!database) {
    throw new Error(`${LOG_PREFIX} Mongo connection is not open.`)
  }
  return database
}

const resolveBlocks = (
  field: Extract<FlattenedField, { type: 'blocks' }>,
  configBlocks: FlattenedBlock[],
): FlattenedBlock[] => [
  ...field.blocks,
  ...(field.blockReferences ?? []).flatMap((block) =>
    typeof block === 'string' ? configBlocks.filter((candidate) => candidate.slug === block) : [block],
  ),
]

/** Mongo dot paths of stored relationships that can point at a tribe; polymorphic ones store `{ relationTo, value }`. */
export const getTribeReferencePaths = (
  fields: FlattenedField[],
  configBlocks: FlattenedBlock[],
  prefix = '',
): string[] =>
  fields.flatMap((field) => {
    switch (field.type) {
      case 'relationship':
      case 'upload': {
        const targets = Array.isArray(field.relationTo) ? field.relationTo : [field.relationTo]
        if (!targets.includes(TRIBES)) {
          return []
        }
        return [`${prefix}${field.name}${Array.isArray(field.relationTo) ? '.value' : ''}`]
      }
      case 'array':
      case 'group':
      case 'tab':
        return getTribeReferencePaths(field.flattenedFields, configBlocks, `${prefix}${field.name}.`)
      case 'blocks':
        return resolveBlocks(field, configBlocks).flatMap((block) =>
          getTribeReferencePaths(block.flattenedFields, configBlocks, `${prefix}${field.name}.`),
        )
      default:
        return []
    }
  })

/** Every collection and version collection whose schema stores a tribe relationship. */
const getReferenceTargets = (payload: MigrationContext['payload']): ReferenceTarget[] =>
  payload.config.collections.flatMap((collection) => {
    const main = {
      collectionName: payload.db.collections[collection.slug].collection.name,
      paths: getTribeReferencePaths(collection.flattenedFields, payload.config.blocks ?? []),
    }
    const versions = collection.versions
      ? [
          {
            collectionName: payload.db.versions[collection.slug].collection.name,
            paths: getTribeReferencePaths(
              buildVersionCollectionFields(payload.config, collection, true),
              payload.config.blocks ?? [],
            ),
          },
        ]
      : []
    return [main, ...versions].filter((target) => target.paths.length > 0)
  })

/** Rewrites BSON ObjectIds that name a tribe as the tribe's string ID; other values, BSON types included, stay as stored. */
export const replaceTribeObjectIDs = (value: StoredValue, tribeIDs: Set<string>): StoredValue => {
  if (value instanceof ObjectId) {
    return tribeIDs.has(value.toHexString()) ? value.toHexString() : value
  }
  if (Array.isArray(value)) {
    return value.map((entry) => replaceTribeObjectIDs(entry, tribeIDs))
  }
  if (!value || typeof value !== 'object' || value instanceof Date || '_bsontype' in value) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, replaceTribeObjectIDs(entry, tribeIDs)]),
  )
}

const withoutID = (row: TribeRow): string => {
  const { _id: _ignored, ...fields } = row
  return BSON.EJSON.stringify(fields, { relaxed: false })
}

/**
 * Re-keys each BSON-keyed tribe under its hex string. Safe to run again after a partial run:
 * an identical string copy means the copy was already made, so only the old row is removed.
 */
const rekeyLegacyTribes = async ({ payload, session }: MigrationContext): Promise<number> => {
  const database = getDatabase(payload)
  const tribes = database.collection<TribeRow>(payload.db.collections[TRIBES].collection.name)
  const legacyRows = await tribes.find({ _id: { $type: 'objectId' } }, { session }).toArray()
  if (!legacyRows.length) {
    return 0
  }

  const ids = legacyRows.map((row) => String(row._id))
  const existing = await tribes.find({ _id: { $in: ids } }, { session }).toArray()
  const existingByID = new Map(existing.map((row) => [String(row._id), row]))
  const copies = legacyRows.filter((row) => !existingByID.has(String(row._id)))
  const shadowed = legacyRows.filter((row) => {
    const twin = existingByID.get(String(row._id))
    return twin && withoutID(twin) !== withoutID(row)
  })

  if (copies.length) {
    await tribes.insertMany(
      copies.map((row) => ({ ...row, _id: String(row._id) })),
      { session },
    )
  }
  if (shadowed.length) {
    await database.collection<TribeRow>(SHADOWED_TRIBES).bulkWrite(
      shadowed.map((row) => ({
        replaceOne: { filter: { _id: row._id }, replacement: row, upsert: true },
      })),
      { session },
    )
    payload.logger.warn(
      `${LOG_PREFIX} ${shadowed.length} legacy tribes already had a different string-keyed row; moved them to ${SHADOWED_TRIBES}: ${shadowed.map((row) => String(row._id)).join(', ')}`,
    )
  }
  await tribes.deleteMany({ _id: { $in: legacyRows.map((row) => row._id) } }, { session })
  return legacyRows.length
}

/**
 * Converted rows stop matching the filter, so each batch reads the next unconverted rows;
 * memory stays bounded however large the version history is.
 */
const convertReferences = async (
  { payload, session }: MigrationContext,
  target: ReferenceTarget,
  tribeIDs: Set<string>,
): Promise<number> => {
  const collection = getDatabase(payload).collection(target.collectionName)
  const objectIDs = [...tribeIDs].map((id) => new ObjectId(id))
  const roots = [...new Set(target.paths.map((path) => path.split('.')[0]))]
  const rows = await collection
    .find(
      { $or: target.paths.map((path) => ({ [path]: { $in: objectIDs } })) },
      {
        limit: REFERENCE_BATCH_SIZE,
        projection: Object.fromEntries(roots.map((root) => [root, 1])),
        session,
      },
    )
    .toArray()
  if (!rows.length) {
    return 0
  }

  const operations: AnyBulkWriteOperation[] = rows.map((row) => ({
    updateOne: {
      filter: { _id: row._id },
      update: {
        $set: Object.fromEntries(
          roots
            .filter((root) => root in row)
            .map((root) => [root, replaceTribeObjectIDs(row[root], tribeIDs)]),
        ),
      },
    },
  }))
  const result = await collection.bulkWrite(operations, { session })
  if (result.modifiedCount < rows.length) {
    throw new Error(
      `${LOG_PREFIX} ${target.collectionName}: ${rows.length - result.modifiedCount} rows still reference tribes by ObjectId after conversion.`,
    )
  }
  return rows.length + (await convertReferences({ payload, session }, target, tribeIDs))
}

/**
 * Moves tribes stored under BSON ObjectIds to the string IDs new tribes use, and rewrites every
 * stored relationship to them, so Payload can query, update and populate them like any other tribe.
 */
export const up = async (args: MigrateUpArgs) => {
  const { payload, session } = args
  const rekeyed = await rekeyLegacyTribes(args)

  // Every ObjectId-shaped tribe ID, not just this run's, so a rerun after a partial run still converts references.
  const tribeIDs = new Set(
    (
      await getDatabase(payload)
        .collection<TribeRow>(payload.db.collections[TRIBES].collection.name)
        .find({}, { projection: { _id: 1 }, session })
        .toArray()
    )
      .map((row) => String(row._id))
      .filter((id) => ObjectId.isValid(id) && new ObjectId(id).toHexString() === id),
  )
  const converted = tribeIDs.size
    ? await getReferenceTargets(payload).reduce<Promise<string[]>>(async (pending, target) => {
        const done = await pending
        const count = await convertReferences(args, target, tribeIDs)
        return count ? [...done, `${target.collectionName} ${count}`] : done
      }, Promise.resolve([]))
    : []

  payload.logger.info(
    `${LOG_PREFIX} Re-keyed ${rekeyed} legacy tribes; converted tribe references in ${converted.length ? converted.join(', ') : 'no documents'}.`,
  )
}

/** String IDs are what Payload writes for every tribe, so there is no earlier format worth restoring. */
export const down = async ({ payload }: MigrateDownArgs) => {
  payload.logger.info(`${LOG_PREFIX} Nothing to undo; tribes keep their string IDs.`)
}
