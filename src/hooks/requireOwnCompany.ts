import { APIError, type CollectionBeforeChangeHook } from 'payload'

import type { AccessUser } from '@/access/types'
import { COMPANY_CONTENT_COLLECTIONS } from '@/ownership/constants'
import { toStringID, type MaybeID } from '@/utilities/toStringID'

type BotAccessUser = Exclude<AccessUser, null | undefined> & {
  bot?: boolean | null
}

const isBotUser = (user: AccessUser): user is BotAccessUser => {
  if (!user) {
    return false
  }

  return 'bot' in user && user.bot === true
}

const isAdminUser = (user: AccessUser): boolean => user?.role?.includes('admin') || false

const canBotBypassOwnership = async ({
  companyID,
  req,
}: {
  companyID: string
  req: Parameters<CollectionBeforeChangeHook>[0]['req']
}): Promise<boolean> => {
  const company = await req.payload.findByID({
    collection: 'companies',
    depth: 0,
    id: companyID,
    overrideAccess: true,
    req,
  })

  if (
    typeof company === 'object' &&
    company !== null &&
    'noAutoPost' in company &&
    company.noAutoPost === true
  ) {
    return false
  }

  return true
}

export const requireOwnCompany: CollectionBeforeChangeHook = async ({
  collection,
  data,
  operation,
  originalDoc,
  req,
}) => {
  if (isAdminUser(req.user)) {
    return data
  }

  const companyInput = (data?.company ?? originalDoc?.company) as MaybeID
  const companyID = toStringID(companyInput)

  if (isBotUser(req.user) && companyID) {
    if (await canBotBypassOwnership({ companyID, req })) {
      return data
    }
  }

  if (isBotUser(req.user) && !companyID) {
    return data
  }

  if (!companyID) {
    return data
  }

  if (operation !== 'create' && !(data && 'company' in data)) {
    return data
  }
  const keepsCompany =
    operation === 'update' && companyID === toStringID(originalDoc?.company as MaybeID)
  const changesCompanyContent =
    keepsCompany && Boolean(req.user) && COMPANY_CONTENT_COLLECTIONS.has(collection.slug)
  // Payload merges unchanged relationships into update data. Joining a Venture
  // does not attach it to another company; the collection/resolver guards edits.
  if (keepsCompany && !changesCompanyContent && !isBotUser(req.user)) {
    return data
  }

  // Supplied attribution is not evidence of the acting user's company ownership.
  const ownerID = toStringID(req.user?.id)

  if (!ownerID) {
    throw new APIError('You can only attach records to companies you own.', 403)
  }

  const { totalDocs } = await req.payload.find({
    collection: 'companies',
    depth: 0,
    limit: 1,
    overrideAccess: true,
    req,
    where: {
      and: [{ id: { equals: companyID } }, { createdBy: { equals: ownerID } }],
    },
  })

  if (totalDocs > 0) {
    return data
  }

  if (changesCompanyContent) {
    throw new APIError(
      'You no longer own this company. Move the record to a company you own, or delete it.',
      403,
    )
  }

  throw new APIError('You can only attach records to companies you own.', 403)
}
