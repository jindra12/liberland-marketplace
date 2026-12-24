import type { MANUAL_AI_REPOST_SKIP_REASONS } from './constants'

export type AiRepostCompany = {
  description?: string | null
  id: string
  image?: string | { id?: string | null } | null
  name: string
  noAutoPost?: boolean | null
  website?: string | null
}

export type AiSocialCandidate = {
  description: string
  imageURL: string | null
  publishedAtISO: string | null
  title: string
  url: string
}

export type AiRepostBatchPlan = {
  concernFlags: string[]
  companyId: string
  description: string
  qualityScore: number
  reason: string
  shouldRepost: boolean
  title: string
  url: string | null
}

export type AiRepostBatchResult = {
  candidate: AiSocialCandidate
  companyId: string
  decision: AiRepostBatchPlan
  isFallback: boolean
}

/** The results of one discovery request, or the error that request failed with. */
export type AiRepostDiscoveryOutcome = {
  error: string | null
  results: AiRepostBatchResult[]
}

export type AiRepostDecision = {
  concernFlags: string[]
  description: string
  qualityScore: number
  reason: string
  shouldRepost: boolean
  title: string
}

/** A source an administrator's assistant found for a company, with the post title and summary it wrote. */
export type ManualAiRepostItem = {
  companyId: string
  description: string
  /** The source's publication date, used only when the page itself carries none. */
  publishedAt: string | null
  title: string
  url: string
}

/** What became of one discovered result: a new post, a result left for an administrator, or neither. */
export type AiRepostPublication = {
  created: number
  heldForReview: ManualAiRepostItem[]
}

export type ManualAiRepostSkipReason = (typeof MANUAL_AI_REPOST_SKIP_REASONS)[number]

export type ManualAiRepostOutcome = {
  companyId: string
  postId: string | null
  reason: ManualAiRepostSkipReason | null
  status: 'created' | 'skipped'
  url: string
}

export type ManualAiRepostCheck =
  | { candidate: AiSocialCandidate; reason: null }
  | { candidate: null; reason: ManualAiRepostSkipReason }
