import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { lock } from 'proper-lockfile'
import { APIError, getDataLoader, type PayloadRequest } from 'payload'

import { isAdminUser } from '@/access/admin'
import type { Company } from '@/payload-types'
import { toStringID } from '@/utilities/toStringID'
import { COMPANY_CHILD_COLLECTIONS, OWNERSHIP_LOCK_STALE_MS } from './constants'
import { pendingTransferSchema } from './schema'
import type { CompanyOwnershipTransfer, OwnedCollection, PendingCompanyTransfer } from './types'

/** Shared across Node workers on this backend host; proper-lockfile renews and recovers stale locks. */
const acquireTransferLock = async (companyID: string, req: PayloadRequest) => {
  const key = createHash('sha256')
    .update(
      `${req.payload.db.connection.host}:${req.payload.db.connection.port}:${req.payload.db.connection.name}:${companyID}`,
    )
    .digest('hex')
  try {
    return await lock(path.join(tmpdir(), `marketplace-ownership-${key}`), {
      realpath: false,
      stale: OWNERSHIP_LOCK_STALE_MS,
    })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ELOCKED') {
      throw new APIError(
        'This company is being transferred. Retry after the current request finishes.',
        409,
      )
    }
    throw error
  }
}

const readCompany = async (companyID: string, req: PayloadRequest): Promise<Company> => {
  const company = await req.payload.db.findOne<Company>({
    collection: 'companies',
    where: { id: { equals: companyID } },
    req,
  })
  if (!company) {
    throw new APIError('Company not found.', 404)
  }
  return company
}

const prepareTransfer = async (
  company: Company,
  newOwnerID: string,
  req: PayloadRequest,
): Promise<PendingCompanyTransfer> => {
  if (company.ownershipTransfer) {
    const pending = pendingTransferSchema.parse(company.ownershipTransfer)
    if (pending.newOwnerID !== newOwnerID) {
      throw new APIError(
        'Finish the pending transfer to its original recipient before transferring again.',
        409,
      )
    }
    return pending
  }

  const previousOwnerID = toStringID(company.createdBy)
  if (previousOwnerID === newOwnerID) {
    throw new APIError('That user already owns this company.', 400)
  }
  const children = await Promise.all(
    COMPANY_CHILD_COLLECTIONS.map(async (collection) => {
      const result = previousOwnerID
        ? await req.payload.find({
            collection,
            depth: 0,
            overrideAccess: true,
            pagination: false,
            req,
            where: {
              and: [
                { company: { equals: company.id } },
                { createdBy: { equals: previousOwnerID } },
              ],
            },
          })
        : { docs: [] }
      return { collection, ids: result.docs.map((doc) => String(doc.id)) }
    }),
  )
  const pending = { previousOwnerID, newOwnerID, children }
  const saved = await req.payload.db.collections.companies.updateOne(
    {
      _id: company.id,
      createdBy: previousOwnerID,
      ownershipTransfer: { $exists: false },
    },
    { $set: { ownershipTransfer: pending } },
  )
  if (saved.matchedCount !== 1) {
    throw new APIError('Company ownership changed. Reload before transferring it.', 409)
  }
  return pending
}

/** Idempotent projections keep editorial content and published/draft status untouched. */
const assignOwner = async (
  collection: OwnedCollection,
  ids: string[],
  pending: PendingCompanyTransfer,
  req: PayloadRequest,
) => {
  if (ids.length === 0) {
    return
  }
  const model = req.payload.db.collections[collection]
  const conflicts = await model.countDocuments({
    _id: { $in: ids },
    createdBy: { $nin: [pending.previousOwnerID, pending.newOwnerID] },
  })
  if (conflicts > 0) {
    throw new APIError(
      'A listing changed owner during this transfer. Resolve the ownership conflict before retrying.',
      409,
    )
  }
  await model.updateMany(
    {
      _id: { $in: ids },
      createdBy: pending.previousOwnerID,
    },
    { $set: { createdBy: pending.newOwnerID } },
  )
  await req.payload.db.versions[collection].updateMany(
    { parent: { $in: ids } },
    { $set: { 'version.createdBy': pending.newOwnerID } },
  )
}

/** Standalone Mongo: persist first, resume on retry, and publish the company owner last. */
export const transferCompanyOwnership = async (args: {
  companyID: string
  newOwnerID: string
  req: PayloadRequest
}): Promise<CompanyOwnershipTransfer> => {
  if (!isAdminUser(args.req.user)) {
    throw new APIError('Only administrators can transfer companies.', 403)
  }
  const release = await acquireTransferLock(args.companyID, args.req)
  try {
    const company = await readCompany(args.companyID, args.req)
    const newOwner = await args.req.payload.findByID({
      collection: 'users',
      id: args.newOwnerID,
      depth: 0,
      disableErrors: true,
      overrideAccess: true,
      req: args.req,
    })
    if (!newOwner) {
      throw new APIError('New owner not found.', 404)
    }
    const pending = await prepareTransfer(company, String(newOwner.id), args.req)
    await pending.children.reduce(async (previous, target) => {
      await previous
      await assignOwner(target.collection, target.ids, pending, args.req)
    }, Promise.resolve())
    await args.req.payload.db.versions.companies.updateMany(
      { parent: company.id },
      { $set: { 'version.createdBy': pending.newOwnerID } },
    )
    // The final single-document write both changes the company owner and unlocks normal edits.
    const completed = await args.req.payload.db.collections.companies.updateOne(
      {
        _id: company.id,
        createdBy: pending.previousOwnerID,
        'ownershipTransfer.newOwnerID': pending.newOwnerID,
      },
      { $set: { createdBy: pending.newOwnerID }, $unset: { ownershipTransfer: 1 } },
    )
    if (completed.matchedCount !== 1) {
      throw new APIError(
        'Company ownership changed before completion. Retry the pending transfer.',
        409,
      )
    }
    args.req.payloadDataLoader = getDataLoader(args.req)
    const count = (collection: OwnedCollection) =>
      pending.children.find((child) => child.collection === collection)?.ids.length ?? 0
    return {
      companyID: company.id,
      previousOwnerID: pending.previousOwnerID,
      newOwnerID: pending.newOwnerID,
      products: count('products'),
      jobs: count('jobs'),
      ventures: count('startups'),
    }
  } finally {
    await release()
  }
}
