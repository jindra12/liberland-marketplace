import type { PayloadRequest } from 'payload'

import { LIKEABLE_COLLECTIONS, type LikeableCollectionSlug } from './constants'
import { toStringID } from '@/utilities/toStringID'

type LikeRequestContext = {
  likedTargetIDsByCollection?: Record<string, Promise<Set<string>>>
}

export const getLikeCollectionConfig = (
  collectionSlug: LikeableCollectionSlug,
): (typeof LIKEABLE_COLLECTIONS)[number] => {
  const config = LIKEABLE_COLLECTIONS.find((entry) => entry.collectionSlug === collectionSlug)

  if (!config) {
    throw new Error(`Unsupported like collection: ${collectionSlug}`)
  }

  return config
}

export const getLikeCollectionSlug = (
  collectionSlug: LikeableCollectionSlug,
): (typeof LIKEABLE_COLLECTIONS)[number]['likeCollectionSlug'] => {
  return getLikeCollectionConfig(collectionSlug).likeCollectionSlug
}

export const getLikeRequestContext = (req: PayloadRequest): LikeRequestContext => {
  if (!req.context || typeof req.context !== 'object') {
    req.context = {}
  }

  return req.context as LikeRequestContext
}

export const clearCachedLikedTargetIDs = ({
  actorKey,
  collectionSlug,
  req,
}: {
  actorKey: string
  collectionSlug: LikeableCollectionSlug
  req: PayloadRequest
}): void => {
  const context = getLikeRequestContext(req)

  if (!context.likedTargetIDsByCollection) {
    return
  }

  delete context.likedTargetIDsByCollection[`${collectionSlug}:${actorKey}`]
}

export const getLikeActorKey = (req: PayloadRequest): string | null => {
  if (req.user?.id) {
    return String(req.user.id)
  }

  return null
}

export const getLikeTargetID = (value: unknown): string | null => {
  return toStringID(value)
}

const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i

/** MongoDB reads an ObjectId in any letter case, so likes are matched to their document in a single spelling. */
export const toLikeTargetKey = (targetID: string): string =>
  OBJECT_ID_PATTERN.test(targetID) ? targetID.toLowerCase() : targetID

export const getCachedLikedTargetIDs = async ({
  actorKey,
  collectionSlug,
  req,
}: {
  actorKey: string
  collectionSlug: LikeableCollectionSlug
  req: PayloadRequest
}): Promise<Set<string>> => {
  const context = getLikeRequestContext(req)
  const cacheKey = `${collectionSlug}:${actorKey}`

  if (!context.likedTargetIDsByCollection) {
    context.likedTargetIDsByCollection = {}
  }

  const existing = context.likedTargetIDsByCollection[cacheKey]
  if (existing) {
    return existing
  }

  const likeCollectionSlug = getLikeCollectionSlug(collectionSlug)
  const promise = req.payload
    .find({
      collection: likeCollectionSlug,
      depth: 0,
      overrideAccess: true,
      pagination: false,
      req,
      select: {
        targetID: true,
      },
      where: {
        userId: {
          equals: actorKey,
        },
      },
    })
    .then((result) => {
      return new Set(
        result.docs
          .map((doc) => getLikeTargetID((doc as { targetID?: unknown }).targetID))
          .filter((targetID): targetID is string => typeof targetID === 'string')
          .map(toLikeTargetKey),
      )
    })

  context.likedTargetIDsByCollection[cacheKey] = promise
  return promise
}
