import pick from 'lodash/pick.js'
import type { CollectionBeforeChangeHook, CollectionSlug, PayloadRequest } from 'payload'

type RankingSource = {
  completenessScore?: number | null
  contentRankScore?: number | null
  createdAt?: string | Date | null
  lastLikeAt?: string | Date | null
  likeCount?: number | null
  publishedAt?: string | Date | null
  purchaseCount?: number | null
  subscriberCount?: number | null
  updatedAt?: string | Date | null
}

type ContentRankingHookConfig = {
  fieldPaths: string[]
  includeSubscriberCount?: boolean
}

const MS_PER_HOUR = 60 * 60 * 1000
const HALF_LIFE_HOURS = 72
const STORED_COUNTER_FIELDS = ['lastLikeAt', 'likeCount', 'purchaseCount', 'subscriberCount'] as const

const getFieldValue = (source: Record<string, unknown> | undefined, path: string): unknown => {
  if (!source) {
    return undefined
  }

  return path.split('.').reduce<unknown>((current, part) => {
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined
    }

    return (current as Record<string, unknown>)[part]
  }, source)
}

const isFilled = (value: unknown): boolean => {
  if (value === null || value === undefined) {
    return false
  }

  if (typeof value === 'string') {
    return /\S/.test(value)
  }

  if (Array.isArray(value)) {
    return value.length > 0
  }

  return true
}

export const toDate = (value: string | Date | null | undefined): Date | null => {
  if (!value) {
    return null
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }

  const parsed = new Date(value)

  return Number.isNaN(parsed.getTime()) ? null : parsed
}

const normalizeDateValue = (value: Date | null): string | null => {
  return value ? value.toISOString() : null
}

export const calculateContentRankScore = ({
  completenessScore,
  createdAt,
  lastLikeAt,
  likeCount,
  publishedAt,
  purchaseCount,
  subscriberCount,
  updatedAt,
  now = new Date(),
}: RankingSource & {
  now?: Date
}): number => {
  const likesSignal = Math.log1p(Math.max(0, likeCount ?? 0))
  const purchaseSignal = Math.log1p(Math.max(0, purchaseCount ?? 0))
  const subscriberSignal = Math.log1p(Math.max(0, subscriberCount ?? 0))
  const completionSignal = Math.max(0, completenessScore ?? 0)
  // A date that has not come yet says nothing about freshness, so the next signal decides.
  const freshestSignalDate = [lastLikeAt, publishedAt, createdAt, updatedAt]
    .map(toDate)
    .find((date) => date !== null && date.getTime() <= now.getTime())

  const recencySignal = freshestSignalDate
    ? Math.exp(-((now.getTime() - freshestSignalDate.getTime()) / MS_PER_HOUR) / HALF_LIFE_HOURS)
    : 0

  return (
    likesSignal * 3 +
    purchaseSignal * 4 +
    subscriberSignal * 2 +
    completionSignal * 1.25 +
    recencySignal * 5
  )
}

/**
 * Counters change in place in the database, so on a save they are read from the stored document:
 * `originalDoc` comes from the latest version on collections with drafts and can be far behind.
 */
const readStoredCounters = async ({
  collection,
  id,
  req,
}: {
  collection: CollectionSlug
  id: string
  req: PayloadRequest
}): Promise<RankingSource> => {
  const stored = await req.payload.db.findOne<RankingSource & { id: string }>({
    collection,
    req,
    where: { id: { equals: id } },
  })

  return stored ? pick(stored, STORED_COUNTER_FIELDS) : {}
}

export const computeContentRanking =
  ({
    fieldPaths,
    includeSubscriberCount = true,
  }: ContentRankingHookConfig): CollectionBeforeChangeHook =>
  async ({ collection, data, operation, originalDoc, req }) => {
    const storedCounters =
      operation === 'update' && originalDoc?.id
        ? await readStoredCounters({ collection: collection.slug, id: String(originalDoc.id), req })
        : {}
    const source = {
      ...(originalDoc && typeof originalDoc === 'object' ? (originalDoc as Record<string, unknown>) : {}),
      ...(data && typeof data === 'object' ? (data as Record<string, unknown>) : {}),
      ...storedCounters,
    }

    const completenessScore = fieldPaths.reduce((score, path) => {
      return score + (isFilled(getFieldValue(source, path)) ? 1 : 0)
    }, 0)

    const nextRankScore = calculateContentRankScore({
      completenessScore,
      createdAt: source.createdAt as string | Date | null | undefined,
      lastLikeAt: source.lastLikeAt as string | Date | null | undefined,
      likeCount: typeof source.likeCount === 'number' ? source.likeCount : null,
      publishedAt: source.publishedAt as string | Date | null | undefined,
      purchaseCount: typeof source.purchaseCount === 'number' ? source.purchaseCount : null,
      subscriberCount: typeof source.subscriberCount === 'number' ? source.subscriberCount : null,
      updatedAt: source.updatedAt as string | Date | null | undefined,
    })

    return {
      ...data,
      completenessScore,
      contentRankScore: nextRankScore,
      lastLikeAt: normalizeDateValue(toDate(source.lastLikeAt as string | Date | null | undefined)),
      ...(includeSubscriberCount
        ? {
            subscriberCount: typeof source.subscriberCount === 'number' ? source.subscriberCount : 0,
          }
        : {}),
    }
  }
