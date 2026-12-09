import { APIError, type PayloadRequest } from 'payload'

import { isAdminUser } from '@/access/admin'

import {
  AI_REPOST_DESCRIPTION_MAX_LENGTH,
  AI_REPOST_TITLE_MAX_LENGTH,
  MANUAL_AI_REPOST_DEFAULT_MAX_AGE_DAYS,
  MANUAL_AI_REPOST_MAX_AGE_DAYS_LIMIT,
  MANUAL_AI_REPOST_MAX_ITEMS,
  MANUAL_AI_REPOST_URL_MAX_LENGTH,
} from './constants'
import { createRepost, getBotSession, type AiBotSession } from './run'
import type {
  AiRepostBatchPlan,
  AiRepostCompany,
  ManualAiRepostCheck,
  ManualAiRepostItem,
  ManualAiRepostOutcome,
  ManualAiRepostSkipReason,
} from './types'
import {
  fetchCandidateOrNull,
  isCandidateAboutCompany,
  isPermittedResultURL,
  isPublishedWithin,
  toISOOrNull,
} from './utils'

const DAY_MS = 24 * 60 * 60 * 1000

const isHTTPURL = (value: string): boolean => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

const getInvalidItemMessage = (item: ManualAiRepostItem): string | null => {
  if (!item.companyId) {
    return 'companyId is required.'
  }
  if (item.url.length > MANUAL_AI_REPOST_URL_MAX_LENGTH || !isHTTPURL(item.url)) {
    return `url must be an http(s) URL of at most ${MANUAL_AI_REPOST_URL_MAX_LENGTH} characters.`
  }
  if (!item.title || item.title.length > AI_REPOST_TITLE_MAX_LENGTH) {
    return `title must be 1 to ${AI_REPOST_TITLE_MAX_LENGTH} characters.`
  }
  if (!item.description || item.description.length > AI_REPOST_DESCRIPTION_MAX_LENGTH) {
    return `description must be 1 to ${AI_REPOST_DESCRIPTION_MAX_LENGTH} characters.`
  }

  return null
}

const assertValidRequest = ({
  items,
  maxAgeDays,
}: {
  items: ManualAiRepostItem[]
  maxAgeDays: number
}): void => {
  if (items.length === 0 || items.length > MANUAL_AI_REPOST_MAX_ITEMS) {
    throw new APIError(`Submit 1 to ${MANUAL_AI_REPOST_MAX_ITEMS} reposts at a time.`, 400)
  }
  if (
    !Number.isInteger(maxAgeDays) ||
    maxAgeDays < 1 ||
    maxAgeDays > MANUAL_AI_REPOST_MAX_AGE_DAYS_LIMIT
  ) {
    throw new APIError(`maxAgeDays must be a whole number from 1 to ${MANUAL_AI_REPOST_MAX_AGE_DAYS_LIMIT}.`, 400)
  }

  const invalid = items
    .map((item, index) => ({ index, message: getInvalidItemMessage(item) }))
    .find((entry) => entry.message !== null)

  if (invalid) {
    throw new APIError(`Item ${invalid.index + 1}: ${invalid.message}`, 400)
  }
}

/** Published, public companies only, like the scheduled run: anonymous access hides drafts and private companies. */
const getCompaniesByID = async ({
  items,
  req,
}: {
  items: ManualAiRepostItem[]
  req: PayloadRequest
}): Promise<Record<string, AiRepostCompany>> => {
  const result = await req.payload.find({
    collection: 'companies',
    depth: 0,
    overrideAccess: false,
    pagination: false,
    where: {
      id: {
        in: Array.from(new Set(items.map((item) => item.companyId))),
      },
    },
  })

  return (result.docs as AiRepostCompany[]).reduce<Record<string, AiRepostCompany>>(
    (accumulator, company) => {
      accumulator[company.id] = company
      return accumulator
    },
    {},
  )
}

/**
 * The same evidence the scheduled run requires before it publishes: an allowed source, a page the backend can read,
 * a publication date inside the window, and a page that is demonstrably about the company.
 */
const checkSource = async ({
  company,
  item,
  windowMs,
}: {
  company: AiRepostCompany
  item: ManualAiRepostItem
  windowMs: number
}): Promise<ManualAiRepostCheck> => {
  if (!isPermittedResultURL({ company, url: item.url })) {
    return { candidate: null, reason: 'source-not-allowed' }
  }

  const fetched = await fetchCandidateOrNull({ company, url: item.url })

  if (!fetched) {
    return { candidate: null, reason: 'source-unreadable' }
  }

  const candidate = {
    ...fetched,
    publishedAtISO: fetched.publishedAtISO ?? toISOOrNull(item.publishedAt),
  }

  if (!candidate.publishedAtISO) {
    return { candidate: null, reason: 'undated' }
  }
  if (!isPublishedWithin({ allowUndated: false, candidate, windowMs })) {
    return { candidate: null, reason: 'too-old' }
  }
  if (!isCandidateAboutCompany({ candidate, company })) {
    return { candidate: null, reason: 'not-about-company' }
  }

  return { candidate, reason: null }
}

const toDecision = (item: ManualAiRepostItem): AiRepostBatchPlan => ({
  companyId: item.companyId,
  concernFlags: [],
  description: item.description,
  qualityScore: 100,
  reason: 'Submitted by an administrator.',
  shouldRepost: true,
  title: item.title,
  url: item.url,
})

const toSkipped = (item: ManualAiRepostItem, reason: ManualAiRepostSkipReason): ManualAiRepostOutcome => ({
  companyId: item.companyId,
  postId: null,
  reason,
  status: 'skipped',
  url: item.url,
})

const publishItem = async ({
  company,
  item,
  req,
  session,
  windowMs,
}: {
  company: AiRepostCompany | undefined
  item: ManualAiRepostItem
  req: PayloadRequest
  session: AiBotSession
  windowMs: number
}): Promise<ManualAiRepostOutcome> => {
  if (!company) {
    return toSkipped(item, 'company-not-found')
  }
  if (company.noAutoPost) {
    return toSkipped(item, 'company-opted-out')
  }

  const check = await checkSource({ company, item, windowMs })

  if (!check.candidate) {
    return toSkipped(item, check.reason)
  }

  const postId = await createRepost({
    candidate: check.candidate,
    company,
    decision: toDecision(item),
    payload: req.payload,
    req: session.request,
    session,
  })

  if (!postId) {
    return toSkipped(item, 'duplicate')
  }

  return { companyId: item.companyId, postId, reason: null, status: 'created', url: check.candidate.url }
}

/**
 * Publishes reposts that an administrator's assistant found, in place of the scheduled run's OpenAI discovery.
 * Each one goes through the scheduled run's checks and is published as the AI bot user.
 */
export const publishManualAiReposts = async ({
  items,
  maxAgeDays = MANUAL_AI_REPOST_DEFAULT_MAX_AGE_DAYS,
  req,
}: {
  items: ManualAiRepostItem[]
  maxAgeDays?: number
  req: PayloadRequest
}): Promise<ManualAiRepostOutcome[]> => {
  if (!isAdminUser(req.user)) {
    throw new APIError('Only administrators can publish AI reposts.', 403)
  }

  assertValidRequest({ items, maxAgeDays })

  const session = await getBotSession(req.payload)

  if (!session) {
    throw new APIError('The AI bot user does not exist on this backend.', 500)
  }

  const companiesByID = await getCompaniesByID({ items, req })

  // One at a time: two items for the same company must each see the post the other created.
  const outcomes = await items.reduce<Promise<ManualAiRepostOutcome[]>>(async (outcomesPromise, item) => {
    const previous = await outcomesPromise

    return [
      ...previous,
      await publishItem({
        company: companiesByID[item.companyId],
        item,
        req,
        session,
        windowMs: maxAgeDays * DAY_MS,
      }),
    ]
  }, Promise.resolve([]))

  console.info('[ai-reposts] manual run completed', {
    created: outcomes.filter((outcome) => outcome.status === 'created').length,
    requestedBy: req.user?.id,
    submitted: items.length,
  })

  return outcomes
}
