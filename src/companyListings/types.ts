import type { z } from 'zod'

import type { claimTokenSchema, companyListingInputSchema } from './schema'

/** What a business's own homepage says about it. */
export type SiteDetails = {
  description: string
  email: string | null
  imageUrl: string | null
  name: string
  phone: string | null
}

export type ExistingCompanyListing = {
  /** True when NSwap's catalogue (an administrator or bot account) holds it, so its owner can claim it. */
  claimable: boolean
  id: string
  name: string
  url: string
}

export type CompanyListingDraft = SiteDetails & {
  existing: ExistingCompanyListing[]
  /** False when the homepage could not be read; the other fields then come from the address alone. */
  fetched: boolean
  website: string
}

export type CompanyListingInput = z.infer<typeof companyListingInputSchema>
export type ClaimToken = z.infer<typeof claimTokenSchema>

export type PublishedCompanyListing = {
  id: string
  imageError: string | null
  name: string
  url: string
}

export type ClaimRequestResult = { status: 'sent'; sentTo: string } | { status: 'review' }

export type ClaimPreview = {
  claimantEmail: string
  claimantName: string
  companyName: string
  expiresAt: string
  sentTo: string
  website: string | null
}

export type JsonLdNode = Record<string, unknown>
