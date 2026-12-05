import { beforeAll, describe, expect, it, vi } from 'vitest'
import { Collection, ObjectId, type Document } from 'mongodb'
import { createLocalReq } from 'payload'
import { down, up } from '@/migrations/20261204_150000_migrate_legacy_tribe_ids'
import { createMongoSecurityFixture } from './mongo/utils'

vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'tribe-migration-test-email',
    defaultFromAddress: 'tribes@example.test',
    defaultFromName: 'Tribe migration tests',
    sendEmail: vi.fn(),
  }),
}))

type Row = Document & { _id: ObjectId | string }

const payload = await createMongoSecurityFixture()
const database = payload.db.connection.db!
const tribes = database.collection<Row>(payload.db.collections.identities.collection.name)
const companies = database.collection<Row>(payload.db.collections.companies.collection.name)
const companyVersions = database.collection<Row>(payload.db.versions.companies.collection.name)
const startups = database.collection<Row>(payload.db.collections.startups.collection.name)
const searchIndex = database.collection<Row>(payload.db.collections.search.collection.name)
const posts = database.collection<Row>(payload.db.collections.posts.collection.name)
const shadowedTribes = database.collection<Row>('identities_legacy_shadowed')

const liberland = new ObjectId()
const prospera = new ObjectId()
const shadowed = new ObjectId()
const interrupted = new ObjectId()
const modern = new ObjectId().toHexString()
const ownerId = new ObjectId()
const companyId = new ObjectId()
const startupId = new ObjectId()
const timestamp = new Date('2026-03-01T12:00:00Z')

const runMigration = async () => up({ payload, req: await createLocalReq({}, payload) })

beforeAll(async () => {
  await tribes.insertMany([
    {
      _id: liberland,
      name: 'Liberland',
      description: 'Stored with a BSON ObjectId.',
      createdBy: ownerId,
      connectedTribes: [prospera],
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    { _id: prospera, name: 'Prospera', createdAt: timestamp, updatedAt: timestamp },
    { _id: shadowed, name: 'Unreachable legacy row', createdAt: timestamp, updatedAt: timestamp },
    {
      _id: shadowed.toHexString(),
      name: 'Readable twin',
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    // A run that stopped after copying but before deleting left an identical string twin behind.
    { _id: interrupted, name: 'Half migrated', createdAt: timestamp, updatedAt: timestamp },
    {
      _id: interrupted.toHexString(),
      name: 'Half migrated',
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      _id: modern,
      name: 'Modern tribe',
      connectedTribes: [liberland.toHexString()],
      createdAt: timestamp,
      updatedAt: timestamp,
    },
  ])
  await companies.insertOne({
    _id: companyId,
    name: 'Liberland company',
    identity: liberland,
    allowedIdentities: [prospera, modern],
    createdBy: ownerId,
    _status: 'published',
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  await companyVersions.insertOne({
    _id: new ObjectId(),
    parent: companyId,
    version: {
      name: 'Liberland company',
      identity: liberland,
      createdBy: ownerId,
      _status: 'published',
    },
    latest: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  await startups.insertOne({
    _id: startupId,
    title: 'Prospera venture',
    identity: prospera,
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  await searchIndex.insertOne({
    _id: new ObjectId(),
    title: 'Liberland',
    doc: { relationTo: 'identities', value: liberland },
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  await posts.insertOne({
    _id: liberland,
    relatedPosts: [
      { relationTo: 'identities', value: liberland },
      { relationTo: 'posts', value: liberland },
    ],
  })
  await companyVersions.insertOne({
    _id: new ObjectId(),
    parent: companyId,
    version: { identity: liberland, createdBy: liberland, name: 'Same-ID author' },
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  await runMigration()
})

describe('legacy tribe ID migration', () => {
  it('re-keys every BSON tribe under its hex string and keeps its fields', async () => {
    expect(await tribes.countDocuments({ _id: { $type: 'objectId' } })).toBe(0)
    expect(await tribes.findOne({ _id: liberland.toHexString() })).toMatchObject({
      name: 'Liberland',
      description: 'Stored with a BSON ObjectId.',
      createdBy: ownerId,
      connectedTribes: [prospera.toHexString()],
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    expect(await tribes.findOne({ _id: interrupted.toHexString() })).toMatchObject({
      name: 'Half migrated',
    })
    expect(await shadowedTribes.findOne({ _id: interrupted })).toBeNull()
  })

  it('keeps an unreachable legacy row aside instead of overwriting its readable twin', async () => {
    expect(await tribes.findOne({ _id: shadowed.toHexString() })).toMatchObject({
      name: 'Readable twin',
    })
    expect(await shadowedTribes.findOne({ _id: shadowed })).toMatchObject({
      name: 'Unreachable legacy row',
    })
  })

  it('rewrites tribe references in documents, versions and the search index, and nothing else', async () => {
    expect(await companies.findOne({ _id: companyId })).toMatchObject({
      identity: liberland.toHexString(),
      allowedIdentities: [prospera.toHexString(), modern],
      createdBy: ownerId,
    })
    expect(await companyVersions.findOne({ parent: companyId })).toMatchObject({
      parent: companyId,
      version: { identity: liberland.toHexString(), createdBy: ownerId },
    })
    expect(await startups.findOne({ _id: startupId })).toMatchObject({
      identity: prospera.toHexString(),
    })
    expect(await searchIndex.findOne({ title: 'Liberland' })).toMatchObject({
      doc: { relationTo: 'identities', value: liberland.toHexString() },
    })
  })

  it('lets Payload filter, populate and update migrated tribes', async () => {
    const filtered = await payload.find({
      collection: 'companies',
      where: { identity: { equals: liberland.toHexString() } },
      depth: 1,
      overrideAccess: true,
    })
    expect(filtered.docs).toHaveLength(1)
    expect(filtered.docs[0]?.identity).toMatchObject({
      id: liberland.toHexString(),
      name: 'Liberland',
    })

    const updated = await payload.update({
      collection: 'identities',
      id: liberland.toHexString(),
      data: { connectedTribes: [prospera.toHexString(), modern] },
      depth: 0,
      overrideAccess: true,
    })
    expect(updated.connectedTribes).toEqual([prospera.toHexString(), modern])
    expect(await tribes.findOne({ _id: liberland.toHexString() })).toMatchObject({
      connectedTribes: [prospera.toHexString(), modern],
    })
  })

  it('preserves non-tribe references even when IDs overlap across collections', async () => {
    expect(await posts.findOne({ _id: liberland })).toMatchObject({
      relatedPosts: [
        { relationTo: 'identities', value: liberland.toHexString() },
        { relationTo: 'posts', value: liberland },
      ],
    })
    expect(await companyVersions.findOne({ 'version.name': 'Same-ID author' })).toMatchObject({
      version: { identity: liberland.toHexString(), createdBy: liberland },
    })
  })

  it('retries a reference conversion without losing a concurrent edit', async () => {
    await companies.updateOne(
      { _id: companyId },
      { $set: { identity: liberland, allowedIdentities: [prospera] } },
    )
    const update = Collection.prototype.updateOne
    const edited = { value: false }
    // The driver method needs its actual collection receiver for the real Mongo write.
    const spy = vi.spyOn(Collection.prototype, 'updateOne').mockImplementation(async function (
      this: Collection,
      ...args
    ) {
      if (this.collectionName === companies.collectionName && !edited.value) {
        edited.value = true
        await update.call(
          this,
          { _id: companyId },
          { $set: { allowedIdentities: [prospera, modern] } },
        )
      }
      return update.apply(this, args)
    })
    try {
      await runMigration()
      expect(edited.value).toBe(true)
      expect(await companies.findOne({ _id: companyId })).toMatchObject({
        identity: liberland.toHexString(),
        allowedIdentities: [prospera.toHexString(), modern],
      })
    } finally {
      spy.mockRestore()
    }
  })

  it('does nothing when run again, and down leaves the string IDs in place', async () => {
    const before = await tribes.find().sort({ _id: 1 }).toArray()
    await runMigration()
    await down({ payload, req: await createLocalReq({}, payload) })
    expect(await tribes.find().sort({ _id: 1 }).toArray()).toEqual(before)
  })
})
