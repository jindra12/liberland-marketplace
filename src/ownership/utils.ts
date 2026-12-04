import {
  APIError,
  commitTransaction,
  initTransaction,
  killTransaction,
  type PayloadRequest,
} from 'payload'

import { isAdminUser } from '@/access/admin'
import { toStringID } from '@/utilities/toStringID'

import { COMPANY_CHILD_COLLECTIONS } from './constants'
import type { CompanyChildCollection, CompanyOwnershipTransfer, OwnedCollection } from './types'

const findChildIDs = async ({
  collection,
  companyID,
  ownerID,
  req,
}: {
  collection: CompanyChildCollection
  companyID: string
  ownerID: string
  req: PayloadRequest
}): Promise<string[]> => {
  const { docs } = await req.payload.find({
    collection,
    depth: 0,
    overrideAccess: true,
    pagination: false,
    req,
    where: {
      and: [{ company: { equals: companyID } }, { createdBy: { equals: ownerID } }],
    },
  })

  return docs.map((doc) => String(doc.id))
}

/**
 * Writes the owner straight to the documents and their version history. A Local API update
 * merges the latest version into the live document, so on a document with a pending draft it
 * would publish or unpublish content, and `addCreatedBy` would restore the old owner anyway.
 */
const assignOwner = async ({
  collection,
  ids,
  ownerID,
  req,
}: {
  collection: OwnedCollection
  ids: string[]
  ownerID: string
  req: PayloadRequest
}) => {
  const transactionID = await req.transactionID
  const session = transactionID ? req.payload.db.sessions[transactionID] : undefined

  await req.payload.db.versions[collection].updateMany(
    { parent: { $in: ids } },
    { $set: { 'version.createdBy': ownerID } },
    { session },
  )
  await req.payload.db.collections[collection].updateMany(
    { _id: { $in: ids } },
    { $set: { createdBy: ownerID } },
    { session },
  )
}

/**
 * Hands a company to another user, with the products, jobs and ventures under it that the
 * previous owner created. Listings other users attached to the company keep their owner.
 */
export const transferCompanyOwnership = async ({
  companyID,
  newOwnerID,
  req,
}: {
  companyID: string
  newOwnerID: string
  req: PayloadRequest
}): Promise<CompanyOwnershipTransfer> => {
  if (!isAdminUser(req.user)) {
    throw new APIError('Only administrators can transfer companies.', 403)
  }

  const [company, newOwner] = await Promise.all([
    req.payload.findByID({
      collection: 'companies',
      depth: 0,
      disableErrors: true,
      id: companyID,
      overrideAccess: true,
      req,
    }),
    req.payload.findByID({
      collection: 'users',
      depth: 0,
      disableErrors: true,
      id: newOwnerID,
      overrideAccess: true,
      req,
    }),
  ])

  if (!company) {
    throw new APIError('Company not found.', 404)
  }

  if (!newOwner) {
    throw new APIError('New owner not found.', 404)
  }

  const ownerID = String(newOwner.id)
  const previousOwnerID = toStringID(company.createdBy)

  if (previousOwnerID === ownerID) {
    throw new APIError('That user already owns this company.', 400)
  }

  const children = await Promise.all(
    COMPANY_CHILD_COLLECTIONS.map(async (collection) => ({
      collection,
      ids: previousOwnerID
        ? await findChildIDs({ collection, companyID: String(company.id), ownerID: previousOwnerID, req })
        : [],
    })),
  )
  const countChildren = (collection: CompanyChildCollection) =>
    children.find((child) => child.collection === collection)?.ids.length ?? 0

  const shouldCommit = await initTransaction(req)

  try {
    // One write at a time: a MongoDB transaction does not take concurrent operations.
    await [...children, { collection: 'companies' as const, ids: [String(company.id)] }].reduce(
      async (previous, target) => {
        await previous
        await assignOwner({ collection: target.collection, ids: target.ids, ownerID, req })
      },
      Promise.resolve(),
    )

    if (shouldCommit) {
      await commitTransaction(req)
    }
  } catch (error) {
    await killTransaction(req)
    throw error
  }

  return {
    companyID: String(company.id),
    jobs: countChildren('jobs'),
    newOwnerID: ownerID,
    previousOwnerID,
    products: countChildren('products'),
    ventures: countChildren('startups'),
  }
}
