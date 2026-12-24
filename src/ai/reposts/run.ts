import { createLocalReq, ValidationError, type Payload } from 'payload'
import chunk from 'lodash/chunk'
import OpenAI from 'openai'
import { randomUUID } from 'node:crypto'

import type { User } from '@/payload-types'
import { acquireBackendLock } from '@/utilities/backendLock/utils'

import { AI_REPOST_BATCH_DELAY_MS, AI_REPOST_BATCH_SIZE } from './constants'
import type {
  AiRepostBatchPlan,
  AiRepostBatchResult,
  AiRepostCompany,
  AiRepostDiscoveryOutcome,
  AiRepostPublication,
  AiSocialCandidate,
  ManualAiRepostItem,
} from './types'
import {
  buildRepostContent,
  discoverBatchRepostPlans,
  discoverFallbackPosts,
  isCandidateAboutCompany,
  isPublisherControlledURL,
  toPostTitle,
} from './utils'
import { fetchPublicResource } from '@/security/utils'
import { PUBLIC_IMAGE_MAX_BYTES } from '@/security/constants'
import { buildAiPublicationKey } from './publicationUtils'
import { findRecentSameStoryPost } from './duplicates'

const isBotUser = (user: unknown): boolean => {
  if (!user || typeof user !== 'object' || !('bot' in user)) {
    return false
  }

  return (user as { bot?: unknown }).bot === true
}

const toSlug = (value: string): string => {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const getUniquePostSlug = (title: string, companyID: string): string => {
  return toSlug(`${title}-${companyID}-${randomUUID()}`)
}

const waitForBatchDelay = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, AI_REPOST_BATCH_DELAY_MS)
  })
}

const getImageUploadType = ({
  buffer,
  responseType,
}: {
  buffer: Buffer
  responseType: string
}): { extension: string; mimeType: string } | null => {
  const normalizedResponseType = responseType.toLowerCase()
  const contentStart = buffer.subarray(0, 512).toString('utf8').trimStart()

  if (normalizedResponseType === 'image/svg+xml' || contentStart.startsWith('<svg')) {
    return {
      extension: 'svg',
      mimeType: 'image/svg+xml',
    }
  }

  if (!normalizedResponseType.startsWith('image/')) {
    return null
  }

  const extension = normalizedResponseType.split('/')[1]?.split('+')[0]

  if (!extension) {
    return null
  }

  return {
    extension,
    mimeType: normalizedResponseType,
  }
}

export type AiBotSession = {
  request: Awaited<ReturnType<typeof createLocalReq>>
  user: {
    bot?: boolean | null
    id: string
    role?: string[] | null
  }
}

const getChatGPTKey = (): string | null => process.env.CHATGPT_KEY || null

const getOpenAIClient = (): OpenAI | null => {
  const key = getChatGPTKey()

  if (!key) {
    return null
  }

  return new OpenAI({ apiKey: key })
}

export const getBotSession = async (payload: Payload): Promise<AiBotSession | null> => {
  const botEmail = process.env.CHATGPT_BOT_EMAIL || 'chatgpt-bot@liberland.marketplace'

  try {
    const result = await payload.find({
      collection: 'users',
      depth: 0,
      limit: 1,
      overrideAccess: true,
      where: {
        OR: [
          {
            bot: {
              equals: true,
            },
          },
          {
            email: {
              equals: botEmail,
            },
          },
        ],
      },
    })

    const botUser = result.docs.find((user): user is User => user.bot === true)

    if (!botUser || !isBotUser(botUser)) {
      return null
    }

    const botUserWithCollection = {
      ...botUser,
      collection: 'users' as const,
    }

    return {
      request: await createLocalReq({ user: botUserWithCollection }, payload),
      user: {
        bot: true,
        id: botUser.id.toString(),
        role: botUser.role,
      },
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)

    console.error('[ai-reposts] failed to load bot user', { error: message })
    throw new Error(`Failed to load the ChatGPT bot user: ${message}`)
  }
}

const uploadImage = async ({
  candidate,
  payload,
  req,
  title,
}: {
  candidate: AiSocialCandidate
  payload: Payload
  req: Awaited<ReturnType<typeof createLocalReq>>
  title: string
}): Promise<string | null> => {
  if (!candidate.imageURL) {
    return null
  }

  try {
    const resource = await fetchPublicResource(candidate.imageURL, PUBLIC_IMAGE_MAX_BYTES)

    if (!resource.response.ok) {
      return null
    }

    const fileBuffer = Buffer.from(resource.bytes)
    const uploadType = getImageUploadType({
      buffer: fileBuffer,
      responseType: resource.response.headers.get('content-type')?.split(';')[0] || '',
    })

    if (!uploadType) {
      return null
    }

    const media = await payload.create({
      collection: 'media',
      data: {
        alt: title,
        createdBy: req.user?.id ?? '',
      },
      file: {
        data: fileBuffer,
        mimetype: uploadType.mimeType,
        // Unique per upload: Payload writes the file before it saves the record, so two
        // concurrent uploads that both want the next free "ai-repost-image-N" overwrite each other.
        name: `ai-repost-image-${randomUUID()}.${uploadType.extension}`,
        size: fileBuffer.byteLength,
      },
      draft: false,
      overrideAccess: false,
      req,
      user: req.user,
    })

    return media.id.toString()
  } catch {
    return null
  }
}

const publishRepost = async ({
  candidate,
  company,
  decision,
  payload,
  req,
  session,
}: {
  candidate: AiSocialCandidate
  company: AiRepostCompany
  decision: AiRepostBatchPlan
  payload: Payload
  req: Awaited<ReturnType<typeof createLocalReq>>
  session: AiBotSession
}): Promise<string | null> => {
  const key = buildAiPublicationKey(company.id, candidate.url)
  const existing = await payload.find({
    collection: 'posts',
    depth: 0,
    limit: 1,
    overrideAccess: true,
    req,
    where: {
      or: [
        { aiPublicationKey: { equals: key } },
        {
          and: [
            { company: { equals: company.id } },
            { repost: { equals: candidate.url } },
            { createdBy: { equals: session.user.id } },
          ],
        },
      ],
    },
  })
  if (existing.docs.length) {
    return null
  }
  const sameStory = await findRecentSameStoryPost({
    companyID: company.id,
    companyName: company.name,
    payload,
    req,
    titles: [decision.title, candidate.title],
  })
  if (sameStory) {
    console.info('[ai-reposts] skipped a story the company already has', {
      companyID: company.id,
      existingPostID: sameStory.id,
      url: candidate.url,
    })
    return null
  }
  const heroImageID = await uploadImage({
    candidate,
    payload,
    req,
    title: decision.title,
  })

  const postData = {
    _status: 'published',
    createdBy: session.user.id,
    company: company.id,
    content: buildRepostContent({
      description: decision.description,
    }),
    heroImage: heroImageID || undefined,
    meta: {
      description: decision.description,
      image: heroImageID || undefined,
      title: decision.title,
    },
    repost: candidate.url,
    slug: getUniquePostSlug(decision.title, company.id),
    title: toPostTitle(decision.title),
  } satisfies Parameters<typeof payload.create>[0]['data'] & {
    repost: string
  }

  try {
    const post = await payload.create({
      collection: 'posts',
      data: postData,
      draft: false,
      overrideAccess: false,
      req,
      user: req.user,
    })

    return post.id.toString()
  } catch (error) {
    if (
      error instanceof ValidationError &&
      error.data.errors.some((entry) => entry.path === 'aiPublicationKey')
    ) {
      return null
    }
    throw error
  }
}

/**
 * Keep the duplicate read and post creation in one critical section, including across cron/admin runs.
 * Returns the new post's ID, or null when the company already has the story.
 */
export const createRepost = async (args: Parameters<typeof publishRepost>[0]): Promise<string | null> => {
  const release = await acquireBackendLock(args.payload, `ai-publication:${args.company.id}`, {
    retries: 60,
    minTimeout: 250,
    maxTimeout: 1000,
  })
  try {
    return await publishRepost(args)
  } finally {
    await release()
  }
}

/** One failed discovery request (an OpenAI timeout, rate limit or invalid response) must not discard the whole run. */
const discoverSafely = async ({
  context,
  discover,
  label,
}: {
  context: Record<string, unknown>
  discover: () => Promise<AiRepostBatchResult[]>
  label: string
}): Promise<AiRepostDiscoveryOutcome> => {
  try {
    return { error: null, results: await discover() }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)

    console.error(`[ai-reposts] ${label} failed`, { ...context, error: message })

    return { error: message, results: [] }
  }
}

const isAboutCompany = ({
  candidate,
  company,
}: {
  candidate: AiSocialCandidate
  company: AiRepostCompany
}): boolean => {
  if (isCandidateAboutCompany({ candidate, company })) {
    return true
  }

  console.info('[ai-reposts] skipped a result that is not about its company', {
    companyID: company.id,
    companyName: company.name,
    title: candidate.title,
    url: candidate.url,
  })

  return false
}

/**
 * Publishes a discovered result when its source is the company itself or a listed news publisher. Anyone can write
 * about a company on other sites, so those results are left for an administrator, who can publish them with
 * `publish_ai_reposts`.
 */
const publishDiscovered = async (
  args: Parameters<typeof createRepost>[0],
): Promise<AiRepostPublication> => {
  const { candidate, company, decision } = args

  if (!isPublisherControlledURL({ company, url: candidate.url })) {
    const item = {
      companyId: company.id,
      description: decision.description,
      publishedAt: candidate.publishedAtISO,
      title: decision.title,
      url: candidate.url,
    }

    console.info('[ai-reposts] left a result for an administrator to review', item)

    return { created: 0, heldForReview: [item] }
  }

  return { created: (await createRepost(args)) ? 1 : 0, heldForReview: [] }
}

const NOTHING_PUBLISHED: AiRepostPublication = { created: 0, heldForReview: [] }

const sumPublications = (publications: AiRepostPublication[]): AiRepostPublication => ({
  created: publications.reduce((sum, publication) => sum + publication.created, 0),
  heldForReview: publications.flatMap((publication) => publication.heldForReview),
})

const getCompaniesForAutoRepost = async (payload: Payload): Promise<AiRepostCompany[]> => {
  const result = await payload.find({
    collection: 'companies',
    depth: 0,
    limit: 100,
    overrideAccess: false,
    pagination: false,
    sort: '-createdAt',
    where: {
      noAutoPost: {
        not_equals: true,
      },
    },
  })

  return result.docs as AiRepostCompany[]
}

export const runAiRepostCycle = async ({
  payload,
}: {
  payload: Payload
}): Promise<{
  created: number
  companiesScanned: number
  failedDiscoveries: number
  heldForReview: ManualAiRepostItem[]
  skipped: boolean
  skippedReason: string | null
}> => {
  if (!getChatGPTKey()) {
    return {
      created: 0,
      companiesScanned: 0,
      failedDiscoveries: 0,
      heldForReview: [],
      skipped: true,
      skippedReason: 'missing-chatgpt-key',
    }
  }

  const openai = getOpenAIClient()

  if (!openai) {
    return {
      created: 0,
      companiesScanned: 0,
      failedDiscoveries: 0,
      heldForReview: [],
      skipped: true,
      skippedReason: 'missing-chatgpt-key',
    }
  }

  const companies = await getCompaniesForAutoRepost(payload)
  const session = await getBotSession(payload)

  if (!session) {
    return {
      created: 0,
      companiesScanned: companies.length,
      failedDiscoveries: 0,
      heldForReview: [],
      skipped: true,
      skippedReason: 'missing-bot-credentials',
    }
  }

  const batchResults = await chunk(companies, AI_REPOST_BATCH_SIZE).reduce(
    async (resultsPromise, companyBatch, batchIndex) => {
      const results = await resultsPromise

      if (batchIndex > 0) {
        await waitForBatchDelay()
      }

      const discovery = await discoverSafely({
        context: { batchIndex, companyIDs: companyBatch.map((company) => company.id) },
        discover: () => discoverBatchRepostPlans({ client: openai, companies: companyBatch }),
        label: 'batch discovery',
      })
      const plans = discovery.results

      const companyByID = companyBatch.reduce<Record<string, AiRepostCompany>>(
        (accumulator, company) => {
          accumulator[company.id] = company
          return accumulator
        },
        {},
      )

      const publications = await Promise.all(
        plans.map(async ({ candidate, companyId, decision, isFallback }) => {
          const company = companyByID[companyId]

          if (
            !company ||
            !decision.shouldRepost ||
            decision.concernFlags.some(
              (flag) => !isFallback || flag !== 'evergreen_company_profile',
            ) ||
            (!isFallback && decision.qualityScore < 70) ||
            !isAboutCompany({ candidate, company })
          ) {
            return NOTHING_PUBLISHED
          }

          return publishDiscovered({
            candidate,
            company,
            decision,
            payload,
            req: session.request,
            session,
          })
        }),
      )

      return [
        ...results,
        {
          ...sumPublications(publications),
          discovered: plans.length,
          error: discovery.error,
        },
      ]
    },
    Promise.resolve(
      [] as Array<AiRepostPublication & { discovered: number; error: string | null }>,
    ),
  )

  const { created, heldForReview } = sumPublications(batchResults)
  const discovered = batchResults.reduce<number>((sum, result) => sum + result.discovered, 0)
  const fallback =
    created === 0
      ? await discoverSafely({
          context: { companiesScanned: companies.length },
          discover: () => discoverFallbackPosts({ client: openai, companies }),
          label: 'fallback discovery',
        })
      : null
  const fallbackPosts = fallback?.results ?? []
  const discoveryErrors = [
    ...batchResults.map((result) => result.error),
    ...(fallback ? [fallback.error] : []),
  ]
  const failedDiscoveries = discoveryErrors.filter((error): error is string => error !== null)
  console.info('[ai-reposts] discovery summary', {
    companiesScanned: companies.length,
    discovered,
    failedDiscoveries: failedDiscoveries.length,
    regularCreated: created,
    fallbackPosts: fallbackPosts.length,
  })
  // One at a time: fallback posts may share a company, and each one must see the posts created before it.
  const fallbackPublications = await fallbackPosts.reduce(async (previous, fallbackPost) => {
    const publications = await previous
    const fallbackCompany = companies.find((company) => company.id === fallbackPost.companyId)

    if (!fallbackCompany) {
      return publications
    }
    if (
      !fallbackPost.decision.shouldRepost ||
      fallbackPost.decision.concernFlags.some((flag) => flag !== 'evergreen_company_profile') ||
      !isAboutCompany({ candidate: fallbackPost.candidate, company: fallbackCompany })
    ) {
      return publications
    }

    const publication = await publishDiscovered({
      candidate: fallbackPost.candidate,
      company: fallbackCompany,
      decision: fallbackPost.decision,
      payload,
      req: session.request,
      session,
    })

    return [...publications, publication]
  }, Promise.resolve<AiRepostPublication[]>([]))
  const fallbackPublication = sumPublications(fallbackPublications)

  // Report a run in which no discovery request succeeded as failed, so the cron script retries it.
  if (discoveryErrors.length > 0 && failedDiscoveries.length === discoveryErrors.length) {
    throw new Error(
      `Every AI repost discovery request failed: ${failedDiscoveries[failedDiscoveries.length - 1]}`,
    )
  }

  return {
    created: created + fallbackPublication.created,
    companiesScanned: companies.length,
    failedDiscoveries: failedDiscoveries.length,
    heldForReview: [...heldForReview, ...fallbackPublication.heldForReview],
    skipped: false,
    skippedReason: null,
  }
}
