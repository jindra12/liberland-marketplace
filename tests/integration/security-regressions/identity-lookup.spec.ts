import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { Collection, ObjectId, type Document } from 'mongodb'
import { createLocalReq } from 'payload'
import { configToSchema } from '@payloadcms/graphql'
import type { User } from '@/payload-types'
import { LEGACY_IDENTITY_BATCH_LIMIT } from '@/security/constants'
import { createMongoSecurityFixture } from './mongo/utils'

// Payload's external GraphQL package uses the CommonJS entry, so use the same instance.
const { graphql }: typeof import('graphql') = createRequire(import.meta.url)('graphql')
vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'tribe-test-email',
    defaultFromAddress: 'tribes@example.test',
    defaultFromName: 'Tribe tests',
    sendEmail: vi.fn(),
  }),
}))

const payload = await createMongoSecurityFixture()
const identities = payload.db.connection.db!.collection<Document & { _id: string | ObjectId }>(
  payload.db.collections.identities.collection.name,
)
const legacyId = new ObjectId()
const companyId = new ObjectId()
const ownerId = new ObjectId()
const imageId = new ObjectId()
const modernId = 'shared-tribe-from-another-backend'
const timestamp = new Date('2026-03-01T12:00:00Z')
const administrator: User = {
  id: ownerId.toHexString(),
  collection: 'users',
  name: 'Tribe administrator',
  email: 'tribe-admin@example.test',
  emailVerified: true,
  role: ['admin'],
  createdAt: timestamp.toISOString(),
  updatedAt: timestamp.toISOString(),
}

beforeAll(async () => {
  await identities.insertMany([
    {
      _id: legacyId,
      name: 'Legacy tribe',
      description: 'An existing tribe stored with a BSON ObjectId.',
      createdBy: ownerId,
      image: imageId,
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    { _id: modernId, name: 'Modern tribe', createdAt: timestamp, updatedAt: timestamp },
  ])
  await payload.db.collections.media.collection.insertOne({
    _id: imageId,
    filename: 'tribe.png',
    mimeType: 'image/png',
    width: 1,
    height: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  await payload.db.collections.companies.collection.insertOne({
    _id: companyId,
    name: 'Affiliated company',
    identity: legacyId,
    _status: 'published',
    createdAt: timestamp,
    updatedAt: timestamp,
  })
})

describe('legacy tribe detail lookups', () => {
  it('reads a legacy ObjectId through the normal Payload detail operation', async () => {
    const tribe = await payload.findByID({
      collection: 'identities',
      id: legacyId.toHexString(),
      depth: 1,
      overrideAccess: false,
    })
    expect(tribe).toMatchObject({
      id: legacyId.toHexString(),
      name: 'Legacy tribe',
      createdBy: ownerId.toHexString(),
      createdAt: timestamp.toISOString(),
      image: { id: imageId.toHexString(), filename: 'tribe.png' },
    })
    expect(tribe).not.toHaveProperty('_id')
    expect(tribe).not.toHaveProperty('__v')
  })

  it('opens the same record with the authenticated admin detail options and field selection', async () => {
    const req = await createLocalReq({ user: administrator }, payload)
    const tribe = await payload.findByID({
      collection: 'identities',
      id: legacyId.toHexString(),
      depth: 0,
      overrideAccess: false,
      includeLockStatus: true,
      select: { name: true },
      req,
    })
    expect(tribe).toMatchObject({ id: legacyId.toHexString(), name: 'Legacy tribe' })
    expect(tribe).not.toHaveProperty('description')
  })

  it('populates company affiliations instead of silently returning null', async () => {
    const company = await payload.findByID({
      collection: 'companies',
      id: companyId.toHexString(),
      depth: 1,
      overrideAccess: false,
    })
    expect(company.identity).toMatchObject({ id: legacyId.toHexString(), name: 'Legacy tribe' })
  })

  it('resolves direct and nested tribe fields through the real GraphQL schema', async () => {
    const result = await graphql({
      schema: configToSchema(payload.config).schema,
      source: `query { Identity(id: "${legacyId}") { id name } Company(id: "${companyId}") { identity { id name } } }`,
      contextValue: { req: await createLocalReq({}, payload) },
    })
    expect(result.errors).toBeUndefined()
    expect(result.data).toMatchObject({
      Identity: { id: legacyId.toHexString(), name: 'Legacy tribe' },
      Company: { identity: { id: legacyId.toHexString(), name: 'Legacy tribe' } },
    })
  })

  it('preserves modern string IDs and returns not-found for missing legacy records', async () => {
    expect(
      await payload.findByID({ collection: 'identities', id: modernId, overrideAccess: false }),
    ).toMatchObject({ id: modernId, name: 'Modern tribe' })
    await expect(
      payload.findByID({
        collection: 'identities',
        id: new ObjectId().toHexString(),
        overrideAccess: false,
      }),
    ).rejects.toMatchObject({ status: 404 })
    await expect(
      payload.findByID({
        collection: 'identities',
        id: 'missing-shared-tribe',
        overrideAccess: false,
      }),
    ).rejects.toMatchObject({ status: 404 })
  })

  it('prefers an existing string ID over a legacy ObjectId with identical text', async () => {
    // Older than the newest legacy row, so the lookup really reaches the legacy fallback.
    const id = ObjectId.createFromTime(legacyId.getTimestamp().getTime() / 1000 - 60)
    await identities.insertMany([
      { _id: id, name: 'Legacy shadow', createdAt: timestamp, updatedAt: timestamp },
      {
        _id: id.toHexString(),
        name: 'Canonical string record',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ])
    expect(
      await payload.findByID({
        collection: 'identities',
        id: id.toHexString(),
        overrideAccess: false,
      }),
    ).toMatchObject({ name: 'Canonical string record' })
    const batch = await payload.find({
      collection: 'identities',
      pagination: false,
      overrideAccess: false,
      where: { id: { in: [id.toHexString()] } },
    })
    expect(batch.docs.map((doc) => doc.name)).toEqual(['Canonical string record'])
  })

  it('combines legacy and modern relationship batches without duplicates, missing records or extra fields', async () => {
    const result = await payload.find({
      collection: 'identities',
      pagination: false,
      overrideAccess: false,
      select: { name: true },
      where: {
        id: {
          in: [
            legacyId.toHexString(),
            modernId,
            legacyId.toHexString(),
            new ObjectId().toHexString(),
          ],
        },
      },
    })
    expect(result.totalDocs).toBe(2)
    expect(result.docs.map((doc) => doc.id).sort()).toEqual(
      [legacyId.toHexString(), modernId].sort(),
    )
    expect(result.docs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: legacyId.toHexString(), name: 'Legacy tribe' }),
        expect.objectContaining({ id: modernId, name: 'Modern tribe' }),
      ]),
    )
    result.docs.forEach((doc) => expect(doc).not.toHaveProperty('description'))
    const filtered = await payload.find({
      collection: 'identities',
      pagination: false,
      overrideAccess: false,
      where: {
        and: [{ id: { in: [legacyId.toHexString()] } }, { name: { equals: 'Another tribe' } }],
      },
    })
    expect(filtered.docs).toEqual([])
  })

  it('keeps collection access denials and row-level filters effective for legacy records', async () => {
    const collection = payload.collections.identities.config
    const read = collection.access.read
    try {
      collection.access.read = () => false
      await expect(
        payload.findByID({
          collection: 'identities',
          id: legacyId.toHexString(),
          overrideAccess: false,
        }),
      ).rejects.toMatchObject({ status: 403 })
      collection.access.read = () => ({ name: { equals: 'Another tribe' } })
      await expect(
        payload.findByID({
          collection: 'identities',
          id: legacyId.toHexString(),
          overrideAccess: false,
        }),
      ).rejects.toMatchObject({ status: 404 })
      expect(
        (
          await payload.find({
            collection: 'identities',
            pagination: false,
            overrideAccess: false,
            where: { id: { in: [legacyId.toHexString(), modernId] } },
          })
        ).docs,
      ).toEqual([])
      collection.access.read = () => ({ name: { equals: 'Legacy tribe' } })
      expect(
        await payload.findByID({
          collection: 'identities',
          id: legacyId.toHexString(),
          overrideAccess: false,
        }),
      ).toMatchObject({ name: 'Legacy tribe' })
    } finally {
      collection.access.read = read
    }
  })

  it('still applies field-level read access to fallback documents', async () => {
    const field = payload.collections.identities.config.flattenedFields.find(
      (field) => field.name === 'description',
    )!
    const access = field.access
    try {
      field.access = { ...access, read: () => false }
      const tribe = await payload.findByID({
        collection: 'identities',
        id: legacyId.toHexString(),
        overrideAccess: false,
      })
      expect(tribe).not.toHaveProperty('description')
    } finally {
      field.access = access
    }
  })

  it('does not migrate or duplicate the stored records while reading them', async () => {
    await payload.findByID({
      collection: 'identities',
      id: legacyId.toHexString(),
      overrideAccess: false,
    })
    const stored = await identities.findOne({ _id: legacyId })
    expect(stored?._id).toEqual(legacyId)
    expect(stored).not.toHaveProperty('id')
    expect(await identities.findOne({ _id: legacyId.toHexString() })).toBeNull()
  })
})

// Missing IDs that still fall inside the legacy ObjectId range, so each one is a real candidate.
const missingLegacyIds = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    ObjectId.createFromTime(1_600_000_000 + index).toHexString(),
  )

/** Driver-level reads of the tribes collection; the driver routes findOne through find. */
const countIdentityReads = async <T>(run: () => Promise<T>) => {
  const prototype: Collection<Document> = Object.getPrototypeOf(identities)
  const find = vi.spyOn(prototype, 'find')
  try {
    const result = await run()
    const reads = find.mock.contexts.filter(
      (context) =>
        context instanceof Collection && context.collectionName === identities.collectionName,
    ).length
    return { result, reads }
  } finally {
    find.mockRestore()
  }
}

describe('legacy tribe lookup cost and query semantics', () => {
  it('answers a large anonymous GraphQL batch with a bounded number of reads', async () => {
    const ids = [legacyId.toHexString(), ...missingLegacyIds(3000)]
    const schema = configToSchema(payload.config).schema
    const req = await createLocalReq({}, payload)
    const { result, reads } = await countIdentityReads(() =>
      graphql({
        schema,
        source: `query Batch($ids: [String]) { Identities(pagination: false, where: { id: { in: $ids } }) { totalDocs docs { id name } } }`,
        variableValues: { ids },
        contextValue: { req },
      }),
    )
    expect(result.errors).toBeUndefined()
    expect(result.data).toMatchObject({
      Identities: { totalDocs: 1, docs: [{ id: legacyId.toHexString(), name: 'Legacy tribe' }] },
    })
    // Payload's own find, at most one legacy bound probe, and one `$in` read for every candidate.
    expect(reads).toBeLessThanOrEqual(3)
  })

  it('resolves only the first legacy candidates of an oversized batch, in request order', async () => {
    const filler = missingLegacyIds(LEGACY_IDENTITY_BATCH_LIMIT)
    const find = (ids: string[]) =>
      payload.find({
        collection: 'identities',
        pagination: false,
        overrideAccess: false,
        where: { id: { in: ids } },
      })
    expect((await find([...filler, legacyId.toHexString()])).docs).toEqual([])
    expect((await find([legacyId.toHexString(), ...filler])).docs.map((doc) => doc.id)).toEqual([
      legacyId.toHexString(),
    ])
  })

  it('honours other id operators instead of re-adding excluded legacy records', async () => {
    const legacy = legacyId.toHexString()
    const excluded = await payload.find({
      collection: 'identities',
      pagination: false,
      overrideAccess: false,
      where: { id: { in: [legacy], not_equals: legacy } },
    })
    expect(excluded.docs).toEqual([])
    const notIn = await payload.find({
      collection: 'identities',
      pagination: false,
      overrideAccess: false,
      where: { id: { in: [legacy, modernId], not_in: [legacy] } },
    })
    expect(notIn.docs.map((doc) => doc.id)).toEqual([modernId])
  })

  it('looks up newly created tribe IDs without probing for legacy records', async () => {
    const fresh = await payload.create({ collection: 'identities', data: { name: 'Fresh tribe' } })
    const legacy = await countIdentityReads(() =>
      payload.findByID({
        collection: 'identities',
        id: legacyId.toHexString(),
        overrideAccess: false,
      }),
    )
    expect(legacy.result).toMatchObject({ name: 'Legacy tribe' })
    expect(legacy.reads).toBeLessThanOrEqual(3)
    const current = await countIdentityReads(() =>
      payload.findByID({ collection: 'identities', id: fresh.id, overrideAccess: false }),
    )
    expect(current.result).toMatchObject({ id: fresh.id, name: 'Fresh tribe' })
    expect(current.reads).toBe(1)
  })
})

describe('Tribe IDs', () => {
  it('generates a fresh ObjectId-shaped Tribe ID and rejects a duplicate one', async () => {
    const created = await payload.create({
      collection: 'identities',
      data: { name: 'Generated tribe' },
    })
    expect(ObjectId.isValid(created.id)).toBe(true)
    await expect(
      payload.create({ collection: 'identities', data: { id: modernId, name: 'Duplicate tribe' } }),
    ).rejects.toThrow()
    expect(
      await payload.count({ collection: 'identities', where: { name: { equals: 'Duplicate tribe' } } }),
    ).toMatchObject({ totalDocs: 0 })
  })
})
