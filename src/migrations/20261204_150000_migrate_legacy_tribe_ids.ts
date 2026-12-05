import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-mongodb'
import { BSON, ObjectId, type Document } from 'mongodb'
import pRetry from 'p-retry'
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
  paths: ReferencePath[]
}

type ReferencePath = { path: string; polymorphic: boolean; many: boolean }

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
    typeof block === 'string'
      ? configBlocks.filter((candidate) => candidate.slug === block)
      : [block],
  ),
]

/** Mongo dot paths of stored relationships that can point at a tribe; polymorphic ones store `{ relationTo, value }`. */
export const getTribeReferencePaths = (
  fields: FlattenedField[],
  configBlocks: FlattenedBlock[],
  prefix = '',
): ReferencePath[] =>
  fields.flatMap((field) => {
    switch (field.type) {
      case 'relationship':
      case 'upload': {
        const targets = Array.isArray(field.relationTo) ? field.relationTo : [field.relationTo]
        if (!targets.includes(TRIBES)) {
          return []
        }
        return [
          {
            path: `${prefix}${field.name}`,
            polymorphic: Array.isArray(field.relationTo),
            many: Boolean(field.hasMany),
          },
        ]
      }
      case 'array':
      case 'group':
      case 'tab':
        return getTribeReferencePaths(
          field.flattenedFields,
          configBlocks,
          `${prefix}${field.name}.`,
        )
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
const replaceTribeObjectIDs = (value: StoredValue, tribeIDs: Set<string>): StoredValue => {
  if (value instanceof ObjectId) {
    return tribeIDs.has(value.toHexString()) ? value.toHexString() : value
  }
  if (Array.isArray(value)) {
    return value.map((entry) => replaceTribeObjectIDs(entry, tribeIDs))
  }
  return value
}

/** Follow only schema-declared relationship leaves; collection-local IDs may overlap. */
export const replaceTribeReference = (
  value: StoredValue,
  segments: string[],
  polymorphic: boolean,
  tribeIDs: Set<string>,
): StoredValue => {
  if (Array.isArray(value)) {
    return value.map((entry) => replaceTribeReference(entry, segments, polymorphic, tribeIDs))
  }
  if (!segments.length) {
    if (!polymorphic) {
      return replaceTribeObjectIDs(value, tribeIDs)
    }
    return value &&
      typeof value === 'object' &&
      !(value instanceof Date) &&
      !(value instanceof ObjectId) &&
      value.relationTo === TRIBES
      ? { ...value, value: replaceTribeObjectIDs(value.value, tribeIDs) }
      : value
  }
  if (!value || typeof value !== 'object' || value instanceof Date || value instanceof ObjectId) {
    return value
  }
  const [field, ...remaining] = segments
  return field in value
    ? { ...value, [field]: replaceTribeReference(value[field], remaining, polymorphic, tribeIDs) }
    : value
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
  const roots = [...new Set(target.paths.map(({ path }) => path.split('.')[0]))]
  const rows = await collection
    .find(
      {
        $or: target.paths.map(({ path, polymorphic, many }) => {
          if (!polymorphic) {
            return { [path]: { $in: objectIDs } }
          }
          return many
            ? { [path]: { $elemMatch: { relationTo: TRIBES, value: { $in: objectIDs } } } }
            : { [`${path}.relationTo`]: TRIBES, [`${path}.value`]: { $in: objectIDs } }
        }),
      },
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

  const count = await rows.reduce<Promise<number>>(async (pending, row) => {
    const previous = await pending
    const changed = await pRetry(
      async () => {
        const current = await collection.findOne(
          { _id: row._id },
          { session, projection: Object.fromEntries(roots.map((root) => [root, 1])) },
        )
        if (!current) {
          return 0
        }
        const next = Object.fromEntries(
          roots
            .filter((root) => root in current)
            .map((root) => [
              root,
              target.paths
                .filter((reference) => reference.path.split('.')[0] === root)
                .reduce<StoredValue>(
                  (value, reference) =>
                    replaceTribeReference(
                      value,
                      reference.path.split('.').slice(1),
                      reference.polymorphic,
                      tribeIDs,
                    ),
                  current[root],
                ),
            ]),
        )
        if (
          roots.every(
            (root) => BSON.EJSON.stringify(next[root]) === BSON.EJSON.stringify(current[root]),
          )
        ) {
          return 0
        }
        const updated = await collection.updateOne(
          {
            _id: row._id,
            $and: roots.map((root) =>
              root in current ? { [root]: { $eq: current[root] } } : { [root]: { $exists: false } },
            ),
          },
          { $set: next },
          { session },
        )
        if (!updated.matchedCount) {
          throw new Error(
            `${LOG_PREFIX} ${target.collectionName}: document changed during migration; retrying.`,
          )
        }
        return updated.modifiedCount
      },
      { retries: 8, minTimeout: 5, maxTimeout: 100 },
    )
    return previous + changed
  }, Promise.resolve(0))
  return count + (await convertReferences({ payload, session }, target, tribeIDs))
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
