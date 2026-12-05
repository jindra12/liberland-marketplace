import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Types } from 'mongoose'
import { createLocalReq, type DataFromCollectionSlug } from 'payload'
import type { Company } from '@/payload-types'
import { transferCompanyOwnership } from '@/ownership/utils'
import { pendingTransferSchema } from '@/ownership/schema'
import { toStringID } from '@/utilities/toStringID'
import { createMongoSecurityFixture } from './mongo/utils'

vi.mock('@/utilities/sendAuthEmail', () => ({ sendAuthEmail: vi.fn() }))
vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'ownership-test-email',
    defaultFromAddress: 'unit@example.test',
    defaultFromName: 'Unit tests',
    sendEmail: vi.fn(),
  }),
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))

const payload = await createMongoSecurityFixture()
const adminID = new Types.ObjectId()
const ownerID = new Types.ObjectId()
const recipientIDs = [new Types.ObjectId(), new Types.ObjectId()]
const companyID = new Types.ObjectId()
const productID = new Types.ObjectId()
const jobID = new Types.ObjectId()
const tribeID = new Types.ObjectId()

beforeEach(async () => {
  await Promise.all(Object.values(payload.db.collections).map((model) => model.deleteMany({})))
  await Promise.all(Object.values(payload.db.versions).map((model) => model.deleteMany({})))
  await payload.db.collections.users.collection.insertMany(
    [adminID, ownerID, ...recipientIDs].map((_id, index) => ({
      _id,
      email: `ownership-${index}@example.test`,
      emailVerified: true,
      role: [index === 0 ? 'admin' : 'user'],
    })),
  )
  await payload.db.collections.identities.collection.insertOne({
    _id: tribeID,
    name: 'Fixture tribe',
  })
  await payload.db.collections.companies.collection.insertOne({
    _id: companyID,
    name: 'Published company',
    identity: tribeID,
    createdBy: ownerID,
    _status: 'published',
  })
  await payload.db.versions.companies.collection.insertOne({
    parent: companyID,
    version: { name: 'Pending company draft', createdBy: ownerID, _status: 'draft' },
    latest: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  await payload.db.collections.products.collection.insertOne({
    _id: productID,
    name: 'Owned product',
    company: companyID,
    createdBy: ownerID,
    _status: 'published',
  })
  await payload.db.versions.products.collection.insertOne({
    parent: productID,
    version: { name: 'Pending product draft', createdBy: ownerID, _status: 'draft' },
    latest: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  await payload.db.collections.jobs.collection.insertOne({
    _id: jobID,
    title: 'Owned job',
    company: companyID,
    createdBy: ownerID,
    _status: 'published',
  })
})

const transfer = async (recipient = recipientIDs[0], actor = adminID) => {
  const user = await payload.findByID({ collection: 'users', id: actor.toHexString(), depth: 0 })
  return transferCompanyOwnership({
    companyID: companyID.toHexString(),
    newOwnerID: recipient.toHexString(),
    req: await createLocalReq({ user }, payload),
  })
}

const readOwners = async () =>
  Promise.all(
    [
      { collection: 'companies' as const, id: companyID },
      { collection: 'products' as const, id: productID },
      { collection: 'jobs' as const, id: jobID },
    ].map(async (target) => {
      const doc = await payload.db.findOne<DataFromCollectionSlug<typeof target.collection>>({
        collection: target.collection,
        where: { id: { equals: String(target.id) } },
      })
      return toStringID(doc?.createdBy)
    }),
  )

const readCompany = () =>
  payload.db.findOne<Company>({
    collection: 'companies',
    where: { id: { equals: String(companyID) } },
  })

describe('Recoverable standalone company ownership transfers', () => {
  it('refuses non-admin callers without changing ownership or persisting a transfer', async () => {
    await expect(transfer(recipientIDs[0], ownerID)).rejects.toThrow('Only administrators')
    expect(await readOwners()).toEqual([ownerID, ownerID, ownerID].map(String))
    const company = await readCompany()
    expect(company!.ownershipTransfer).toBeUndefined()
  })

  it('persists an interrupted plan, blocks edits and retargeting, and repairs versions on retry', async () => {
    const failure = vi
      .spyOn(payload.db.versions.products.collection, 'updateMany')
      .mockRejectedValueOnce(new Error('Interrupted product version write'))
    await expect(transfer()).rejects.toThrow('Interrupted product version write')
    failure.mockRestore()

    expect(await readOwners()).toEqual([ownerID, recipientIDs[0], ownerID].map(String))
    const pending = await readCompany()
    expect(pendingTransferSchema.parse(pending!.ownershipTransfer).newOwnerID).toBe(
      String(recipientIDs[0]),
    )
    await expect(transfer(recipientIDs[1])).rejects.toThrow('original recipient')

    const admin = await payload.findByID({ collection: 'users', id: String(adminID) })
    await expect(
      payload.update({
        collection: 'companies',
        id: String(companyID),
        data: { name: 'Conflicting edit' },
        draft: true,
        req: await createLocalReq({ user: admin }, payload),
      }),
    ).rejects.toThrow('transfer is pending')
    await expect(
      payload.delete({
        collection: 'products',
        id: String(productID),
        req: await createLocalReq({ user: admin }, payload),
      }),
    ).rejects.toThrow('transfer is pending')
    const visible = await payload.findByID({
      collection: 'companies',
      id: String(companyID),
      overrideAccess: false,
      req: await createLocalReq({ user: admin }, payload),
    })
    expect(visible.ownershipTransfer).toBeUndefined()

    expect(await transfer()).toMatchObject({
      products: 1,
      jobs: 1,
      newOwnerID: String(recipientIDs[0]),
    })
    expect(await readOwners()).toEqual(
      [recipientIDs[0], recipientIDs[0], recipientIDs[0]].map(String),
    )
    const company = await readCompany()
    expect(company!.ownershipTransfer).toBeUndefined()
    expect(company!.name).toBe('Published company')
    expect(company!._status).toBe('published')
    const versions = await payload.findVersions({
      collection: 'products',
      where: { parent: { equals: String(productID) } },
      depth: 0,
    })
    expect(toStringID(versions.docs[0].version.createdBy)).toBe(String(recipientIDs[0]))
    expect(versions.docs[0].version.name).toBe('Pending product draft')
  })

  it('rejects overlapping destinations instead of splitting company and listing ownership', async () => {
    const entered = vi.fn<() => void>()
    const release = vi.fn<() => void>()
    const started = new Promise<void>((resolve) => entered.mockImplementation(resolve))
    const gate = new Promise<void>((resolve) => release.mockImplementation(resolve))
    const collection = payload.db.versions.products.collection
    const update = collection.updateMany.bind(collection)
    const blocked = vi.spyOn(collection, 'updateMany').mockImplementationOnce(async (...args) => {
      entered()
      await gate
      return update(...args)
    })
    const first = transfer(recipientIDs[0])
    try {
      await started
      await expect(transfer(recipientIDs[1])).rejects.toThrow('being transferred')
    } finally {
      release()
      blocked.mockRestore()
    }
    await first
    const owners = await readOwners()
    expect(new Set(owners).size).toBe(1)
    expect(owners[0]).toBe(String(recipientIDs[0]))
  })

  it('transfers normally created companies without publishing their pending draft', async () => {
    const owner = await payload.findByID({ collection: 'users', id: String(ownerID) })
    const company = await payload.create({
      collection: 'companies',
      user: owner,
      data: { name: 'Published through Payload', identity: String(tribeID), _status: 'published' },
    })
    await payload.update({
      collection: 'companies',
      id: company.id,
      user: owner,
      draft: true,
      data: { name: 'Still a draft' },
    })
    const admin = await payload.findByID({ collection: 'users', id: String(adminID) })
    await transferCompanyOwnership({
      companyID: company.id,
      newOwnerID: String(recipientIDs[0]),
      req: await createLocalReq({ user: admin }, payload),
    })
    const live = await payload.findByID({ collection: 'companies', id: company.id, depth: 0 })
    const draft = await payload.findByID({
      collection: 'companies',
      id: company.id,
      draft: true,
      depth: 0,
    })
    expect(live.name).toBe('Published through Payload')
    expect(draft.name).toBe('Still a draft')
    expect([toStringID(live.createdBy), toStringID(draft.createdBy)]).toEqual(
      [recipientIDs[0], recipientIDs[0]].map(String),
    )
  })

  it('allows a new transfer after the previous one completes, preserving historical owner permissions', async () => {
    await transfer(recipientIDs[0])
    await transfer(recipientIDs[1])
    expect(await readOwners()).toEqual(
      [recipientIDs[1], recipientIDs[1], recipientIDs[1]].map(String),
    )
    const versions = await payload.findVersions({
      collection: 'companies',
      where: { parent: { equals: String(companyID) } },
      depth: 0,
    })
    expect(
      versions.docs.every(
        (version) => toStringID(version.version.createdBy) === String(recipientIDs[1]),
      ),
    ).toBe(true)
  })
})
