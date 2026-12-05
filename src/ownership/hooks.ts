import {
  APIError,
  type CollectionBeforeChangeHook,
  type CollectionBeforeDeleteHook,
  type PayloadRequest,
} from 'payload'
import type { Company } from '@/payload-types'
import { toStringID } from '@/utilities/toStringID'
import { OWNED_COLLECTIONS } from './constants'

const assertNotTransferring = async (companyIDs: string[], req: PayloadRequest) => {
  await Promise.all(
    [...new Set(companyIDs)].map(async (id) => {
      const company = await req.payload.db.findOne<Company>({
        collection: 'companies',
        where: { id: { equals: id } },
        req,
      })
      if (company?.ownershipTransfer) {
        throw new APIError(
          'Company ownership transfer is pending. Finish it before editing its listings.',
          409,
        )
      }
    }),
  )
}

export const guardCompanyOwnershipChange: CollectionBeforeChangeHook = async (args) => {
  if (!OWNED_COLLECTIONS.has(args.collection.slug)) {
    return args.data
  }
  const ids =
    args.collection.slug === 'companies'
      ? [toStringID(args.originalDoc)]
      : [toStringID(args.originalDoc?.company), toStringID(args.data.company)]
  await assertNotTransferring(
    ids.filter((id): id is string => Boolean(id)),
    args.req,
  )
  return args.data
}

export const guardCompanyOwnershipDelete: CollectionBeforeDeleteHook = async (args) => {
  if (!OWNED_COLLECTIONS.has(args.collection.slug)) {
    return
  }
  const doc = await args.req.payload.findByID({
    collection: args.collection.slug,
    id: args.id,
    depth: 0,
    overrideAccess: true,
    req: args.req,
  })
  const companyID =
    args.collection.slug === 'companies'
      ? String(args.id)
      : 'company' in doc
        ? toStringID(doc.company)
        : null
  if (companyID) {
    await assertNotTransferring([companyID], args.req)
  }
}
