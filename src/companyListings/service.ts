import { APIError, type Payload, type PayloadRequest } from 'payload'
import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible'

import { isAdminUser } from '@/access/admin'
import { TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'
import { createMediaFromSource } from '@/mcp/mediaSource'
import { moveCompanyOwnership } from '@/ownership/utils'
import type { User } from '@/payload-types'
import { sendAuthEmail } from '@/utilities/sendAuthEmail'
import { toStringID } from '@/utilities/toStringID'
import { readClaimToken, signClaimToken } from './claimToken'
import {
  CLAIM_TOKEN_TTL_MS,
  CLAIMS_PER_COMPANY_PER_HOUR,
  CLAIMS_PER_USER_PER_HOUR,
  LISTING_EXISTING_LIMIT,
  LISTINGS_PER_USER_PER_DAY,
} from './constants'
import { fallbackSiteDetails, readSiteDetails } from './draft'
import type {
  ClaimPreview,
  ClaimRequestResult,
  CompanyListingDraft,
  CompanyListingInput,
  ExistingCompanyListing,
  PublishedCompanyListing,
} from './types'
import {
  buildClaimConfirmURL,
  buildFrontendCompanyURL,
  escapeHTML,
  formatWebsite,
  getWebsiteHost,
  isSameWebsite,
  normalizeWebsite,
  truncateText,
} from './utils'

const listingsPerUser = new RateLimiterMemory({ points: LISTINGS_PER_USER_PER_DAY, duration: 86_400 })
const claimsPerUser = new RateLimiterMemory({ points: CLAIMS_PER_USER_PER_HOUR, duration: 3600 })
const claimsPerCompany = new RateLimiterMemory({ points: CLAIMS_PER_COMPANY_PER_HOUR, duration: 3600 })

const consumeLimit = async (limiter: RateLimiterMemory, key: string, message: string): Promise<void> => {
  try {
    await limiter.consume(key)
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      throw new APIError(message, 429)
    }
    throw error
  }
}

const requireWebsite = (value: string): URL => {
  const website = normalizeWebsite(value)
  if (!website) {
    throw new APIError('Give the business website as an address such as www.example.com.', 400)
  }
  return website
}

const requireListingUser = (req: PayloadRequest): User => {
  const user = req.user
  if (!user || user.collection !== 'users') {
    throw new APIError('Sign in to list a business.', 401)
  }
  if (!user.emailVerified && !isAdminUser(user)) {
    throw new APIError('Verify your email address before publishing.', 403)
  }
  return user
}

/** NSwap's catalogue lists businesses under administrator or bot accounts; their real owners may claim them. */
const isCatalogueOwner = (user: Pick<User, 'bot' | 'role'>): boolean => isAdminUser(user) || user.bot === true

const findCatalogueOwnerIDs = async (payload: Payload, ownerIDs: string[]): Promise<Set<string>> => {
  if (ownerIDs.length === 0) {
    return new Set()
  }
  const owners = await payload.find({
    collection: 'users',
    depth: 0,
    limit: ownerIDs.length,
    overrideAccess: true,
    where: { id: { in: ownerIDs } },
  })
  return new Set(owners.docs.filter(isCatalogueOwner).map((owner) => String(owner.id)))
}

/** Published listings for the same website, so an owner claims theirs instead of listing it twice. */
export const findExistingListings = async (
  payload: Payload,
  website: string,
): Promise<ExistingCompanyListing[]> => {
  const host = getWebsiteHost(website)
  if (!host) {
    return []
  }
  const result = await payload.find({
    collection: 'companies',
    depth: 0,
    limit: LISTING_EXISTING_LIMIT,
    overrideAccess: true,
    where: { and: [{ website: { contains: host } }, { _status: { equals: 'published' } }] },
  })
  const matches = result.docs.filter(
    (company) => typeof company.website === 'string' && isSameWebsite(company.website, website),
  )
  const ownerIDs = [
    ...new Set(matches.map((company) => toStringID(company.createdBy)).filter((id): id is string => id !== null)),
  ]
  const catalogueOwnerIDs = await findCatalogueOwnerIDs(payload, ownerIDs)
  return matches.map((company) => {
    const ownerID = toStringID(company.createdBy)
    return {
      claimable: ownerID === null || catalogueOwnerIDs.has(ownerID),
      id: String(company.id),
      name: company.name,
      url: buildFrontendCompanyURL(String(company.id)),
    }
  })
}

export const draftCompanyListing = async (payload: Payload, value: string): Promise<CompanyListingDraft> => {
  const website = requireWebsite(value)
  const formatted = formatWebsite(website)
  const [details, existing] = await Promise.all([
    readSiteDetails(website),
    findExistingListings(payload, formatted),
  ])
  return {
    ...(details ?? fallbackSiteDetails(website)),
    existing,
    fetched: details !== null,
    website: formatted,
  }
}

/** A logo that cannot be imported does not stop the listing; the owner can add one later. */
const importListingImage = async (
  req: PayloadRequest,
  imageUrl: string | undefined,
  name: string,
): Promise<{ error: string | null; id: string | null }> => {
  if (!imageUrl) {
    return { error: null, id: null }
  }
  try {
    const media = await createMediaFromSource(req, { alt: name, sourceUrl: imageUrl })
    return { error: null, id: media.id }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'The logo could not be imported.', id: null }
  }
}

export const publishCompanyListing = async (
  req: PayloadRequest,
  input: CompanyListingInput,
): Promise<PublishedCompanyListing> => {
  const user = requireListingUser(req)
  const website = formatWebsite(requireWebsite(input.website))
  const existing = await findExistingListings(req.payload, website)
  if (existing.length > 0) {
    throw new APIError('This business is already listed. Claim the existing listing instead.', 409, { existing })
  }
  const identity = await req.payload.findByID({
    collection: 'identities',
    depth: 0,
    disableErrors: true,
    id: input.identity,
    overrideAccess: true,
  })
  if (!identity) {
    throw new APIError('Choose a tribe for the listing.', 400)
  }
  await consumeLimit(listingsPerUser, String(user.id), 'You have listed many businesses today. Try again tomorrow.')
  const image = await importListingImage(req, input.imageUrl, input.name)
  try {
    const company = await req.payload.create({
      collection: 'companies',
      data: {
        _status: 'published',
        description: input.description,
        email: input.email,
        identity: identity.id,
        isPrivate: false,
        name: input.name,
        phone: input.phone,
        website,
        ...(image.id ? { image: image.id } : {}),
      },
      draft: false,
      overrideAccess: false,
      req,
      user,
    })
    return {
      id: String(company.id),
      imageError: image.error,
      name: company.name,
      url: buildFrontendCompanyURL(String(company.id)),
    }
  } catch (error) {
    if (image.id) {
      await req.payload.delete({ collection: 'media', id: image.id, overrideAccess: true }).catch(() => null)
    }
    throw error
  }
}

const readClaimAddress = async (email: string | null | undefined, website: string | null | undefined) => {
  if (email) {
    return email
  }
  const url = website ? normalizeWebsite(website) : null
  return url ? ((await readSiteDetails(url))?.email ?? null) : null
}

const buildClaimEmail = (args: {
  claimant: User
  companyName: string
  link: string
  website: string | null
}): string => {
  const claimant = `${escapeHTML(args.claimant.name || args.claimant.email)} (${escapeHTML(args.claimant.email)})`
  const company = `<strong>${escapeHTML(args.companyName)}</strong>${args.website ? ` (${escapeHTML(args.website)})` : ''}`
  return `
    <h1>Is this your business?</h1>
    <p>${claimant} asked to manage the NSwap listing for ${company}.</p>
    <p>We sent this to the contact address of that business. If this person should manage the listing, review and confirm it here:</p>
    <p><a href="${escapeHTML(args.link)}">Review the request</a></p>
    <p>The link expires in 24 hours. If you don't know this person, ignore this email and nothing changes.</p>
  `
}

/**
 * Starts a claim on a catalogued listing. The business proves the claim by confirming a link sent to its own contact
 * address (the listing's email, else one on its website); without an address, administrators review the request.
 */
export const requestCompanyClaim = async (req: PayloadRequest, companyID: string): Promise<ClaimRequestResult> => {
  const user = requireListingUser(req)
  const company = await req.payload.findByID({
    collection: 'companies',
    depth: 0,
    disableErrors: true,
    id: companyID,
    overrideAccess: true,
  })
  if (!company || company._status !== 'published') {
    throw new APIError('Listing not found.', 404)
  }
  const previousOwnerID = toStringID(company.createdBy)
  if (previousOwnerID === String(user.id)) {
    throw new APIError('You already manage this listing.', 409)
  }
  if (previousOwnerID && !(await findCatalogueOwnerIDs(req.payload, [previousOwnerID])).has(previousOwnerID)) {
    throw new APIError('This listing is managed by its owner. Contact them through the listing.', 403)
  }
  await consumeLimit(claimsPerUser, String(user.id), 'Too many claims. Try again in an hour.')
  await consumeLimit(claimsPerCompany, String(company.id), 'This listing was claimed recently. Try again in an hour.')
  const address = await readClaimAddress(company.email, company.website)
  if (!address) {
    await req.payload.create({
      collection: 'information-requests',
      data: {
        // The user field names the claimant; the id leads so truncation never drops it.
        reason: truncateText(`Ownership claim ${company.id}: ${company.name}, no contact address`, TEXT_INPUT_MAX_LENGTH),
        user: user.id,
      },
      overrideAccess: false,
      req,
      user,
    })
    return { status: 'review' }
  }
  const token = signClaimToken(
    {
      address,
      claimantID: String(user.id),
      companyID: String(company.id),
      expiresAt: Date.now() + CLAIM_TOKEN_TTL_MS,
      previousOwnerID,
    },
    req.payload.secret,
  )
  await sendAuthEmail({
    html: buildClaimEmail({
      claimant: user,
      companyName: company.name,
      link: buildClaimConfirmURL(token),
      website: company.website ?? null,
    }),
    subject: `Confirm who manages ${company.name} on NSwap`,
    to: address,
  })
  return { sentTo: address, status: 'sent' }
}

const readClaim = async (payload: Payload, token: string) => {
  const claim = readClaimToken(token, payload.secret)
  if (!claim) {
    throw new APIError('This link is invalid or has expired. Ask for a new one from the listing page.', 400)
  }
  const [company, claimant] = await Promise.all([
    payload.findByID({ collection: 'companies', depth: 0, disableErrors: true, id: claim.companyID, overrideAccess: true }),
    payload.findByID({ collection: 'users', depth: 0, disableErrors: true, id: claim.claimantID, overrideAccess: true }),
  ])
  if (!company || !claimant || claimant.banned) {
    throw new APIError('This listing or account no longer exists.', 404)
  }
  return { claim, claimant, company }
}

/** What the confirmation page shows the business before it confirms; GET never changes anything. */
export const previewCompanyClaim = async (payload: Payload, token: string): Promise<ClaimPreview> => {
  const { claim, claimant, company } = await readClaim(payload, token)
  return {
    claimantEmail: claimant.email,
    claimantName: claimant.name || claimant.email,
    companyName: company.name,
    expiresAt: new Date(claim.expiresAt).toISOString(),
    sentTo: claim.address,
    website: company.website ?? null,
  }
}

/** Moves the listing, with its products, jobs and ventures, to the claimant once the business confirms. */
export const confirmCompanyClaim = async (
  req: PayloadRequest,
  token: string,
): Promise<PublishedCompanyListing> => {
  const { claim, company } = await readClaim(req.payload, token)
  const result = {
    id: String(company.id),
    imageError: null,
    name: company.name,
    url: buildFrontendCompanyURL(String(company.id)),
  }
  const ownerID = toStringID(company.createdBy)
  if (ownerID === claim.claimantID) {
    return result
  }
  if (ownerID !== claim.previousOwnerID) {
    throw new APIError('This listing changed owner after the link was sent.', 409)
  }
  await moveCompanyOwnership({ companyID: claim.companyID, newOwnerID: claim.claimantID, req })
  return result
}
