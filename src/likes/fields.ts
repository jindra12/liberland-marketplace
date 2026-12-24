import type { CheckboxField, Field, NumberField } from 'payload'

import type { LikeableCollectionSlug } from './constants'
import { createContentRankingFields } from '@/fields/contentRankingFields'
import { keepStoredCounter } from '@/hooks/keepStoredCounter'
import { getCachedLikedTargetIDs, getLikeActorKey, getLikeTargetID, toLikeTargetKey } from './utils'

const likeCountField: NumberField = {
  name: 'likeCount',
  type: 'number',
  defaultValue: 0,
  admin: {
    hidden: true,
    readOnly: true,
  },
  access: {
    create: () => false,
    update: () => false,
  },
  hooks: {
    beforeChange: [keepStoredCounter],
  },
}

const buildHasLikedField = (collectionSlug: LikeableCollectionSlug): CheckboxField => ({
  name: 'hasLiked',
  type: 'checkbox',
  virtual: true,
  admin: {
    hidden: true,
    readOnly: true,
  },
  access: {
    create: () => false,
    update: () => false,
  },
  hooks: {
    afterRead: [
      async ({ data, req }) => {
        const targetID = getLikeTargetID(data)
        if (!targetID) {
          return false
        }

        const actorKey = getLikeActorKey(req)
        if (!actorKey) {
          return false
        }

        const likedTargetIDs = await getCachedLikedTargetIDs({
          actorKey,
          collectionSlug,
          req,
        })

        return likedTargetIDs.has(toLikeTargetKey(targetID))
      },
    ],
  },
})

type LikeableFieldOptions = {
  includeSubscriberCount?: boolean
}

export const createLikeableFields = (
  collectionSlug: LikeableCollectionSlug,
  options: LikeableFieldOptions = {},
): Field[] => {
  return [
    likeCountField,
    ...createContentRankingFields({
      includeSubscriberCount: options.includeSubscriberCount,
    }),
    buildHasLikedField(collectionSlug),
  ]
}
