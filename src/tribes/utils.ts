import {
  APIError,
  type CollectionSlug,
  type DataFromCollectionSlug,
  type PayloadRequest,
  type Where,
} from 'payload'

import { activeListingWhere } from '@/listings/utils'
import { toStringID } from '@/utilities/toStringID'

import {
  TRIBE_DISTANCE_BONUS,
  TRIBE_DISTANCE_BONUS_DECAY,
  TRIBE_FEED_DEFAULT_LIMIT,
  TRIBE_FEED_MAX_LIMIT,
  TRIBE_FEED_MAX_WINDOW,
  TRIBE_NETWORK_MAX_DISTANCE,
  TRIBE_NETWORK_MAX_SIZE,
} from './constants'
import type {
  TribeDistance,
  TribeFeedArgs,
  TribeRankedGroup,
  TribeRankedPage,
  TribeRankedSlug,
  TribeScoreField,
} from './types'

export const getTribeDistanceBonus = ({
  distance,
  scoreField,
}: {
  distance: number
  scoreField: TribeScoreField
}): number => {
  return TRIBE_DISTANCE_BONUS[scoreField] * TRIBE_DISTANCE_BONUS_DECAY ** distance
}

/**
 * Walks `connectedTribes` breadth-first from the tribe, so every tribe keeps its shortest distance.
 * Links are one-way: a tribe chooses whose content its homepage includes.
 */
export const getTribeNetwork = async ({
  req,
  tribeId,
}: {
  req: PayloadRequest
  tribeId: string
}): Promise<TribeDistance[]> => {
  const visit = async (
    frontier: string[],
    distance: number,
    network: TribeDistance[],
  ): Promise<TribeDistance[]> => {
    if (
      !frontier.length ||
      distance >= TRIBE_NETWORK_MAX_DISTANCE ||
      network.length >= TRIBE_NETWORK_MAX_SIZE
    ) {
      return network
    }

    const tribes = await req.payload.find({
      collection: 'identities',
      depth: 0,
      overrideAccess: false,
      pagination: false,
      req,
      where: {
        id: {
          in: frontier,
        },
      },
    })
    const known = new Set(network.map((tribe) => tribe.id))
    const next = [
      ...new Set(
        tribes.docs.flatMap((tribe) =>
          (tribe.connectedTribes ?? [])
            .map(toStringID)
            .filter((id): id is string => id !== null && !known.has(id)),
        ),
      ),
    ].slice(0, TRIBE_NETWORK_MAX_SIZE - network.length)

    return visit(next, distance + 1, [
      ...network,
      ...next.map((id) => ({ distance: distance + 1, id })),
    ])
  }

  return visit([tribeId], 0, [{ distance: 0, id: tribeId }])
}

/** Feed arguments come from clients, so keep only well-formed tribes and each tribe's nearest distance. */
export const groupTribesByDistance = (
  tribes: TribeDistance[],
): Array<{ distance: number; ids: string[] }> => {
  if (tribes.length > TRIBE_NETWORK_MAX_SIZE) {
    throw new APIError(`At most ${TRIBE_NETWORK_MAX_SIZE} tribes can be ranked together.`, 400)
  }

  const nearest = tribes
    .filter(
      (tribe) =>
        Boolean(tribe.id) &&
        Number.isInteger(tribe.distance) &&
        tribe.distance >= 0 &&
        tribe.distance <= TRIBE_NETWORK_MAX_DISTANCE,
    )
    .reduce((distances, tribe) => {
      return distances.set(
        tribe.id,
        Math.min(distances.get(tribe.id) ?? tribe.distance, tribe.distance),
      )
    }, new Map<string, number>())

  return [...new Set(nearest.values())]
    .sort((left, right) => left - right)
    .map((distance) => ({
      distance,
      ids: [...nearest].filter(([, tribeDistance]) => tribeDistance === distance).map(([id]) => id),
    }))
}

export const getTribeFeedWindow = (args: Pick<TribeFeedArgs, 'limit' | 'page'>) => {
  const limit = Math.min(
    TRIBE_FEED_MAX_LIMIT,
    Math.max(1, Math.floor(args.limit ?? TRIBE_FEED_DEFAULT_LIMIT)),
  )
  const page = Math.max(1, Math.floor(args.page ?? 1))

  return {
    limit,
    page,
    window: page * limit,
  }
}

/**
 * Each group arrives sorted by its stored score and shares one bonus, so the top `page * limit`
 * of every group always contains the top `page * limit` of the merged ranking.
 */
export const rankTribeGroups = <TDoc extends { id: string | number }>({
  getScore,
  groups,
  limit,
  page,
  scoreField,
}: {
  getScore: (doc: TDoc) => number
  groups: TribeRankedGroup<TDoc>[]
  limit: number
  page: number
  scoreField: TribeScoreField
}): TribeRankedPage<TDoc> => {
  const start = (page - 1) * limit
  const totalDocs = groups.reduce((sum, group) => sum + group.totalDocs, 0)
  const ranked = groups
    .flatMap((group) =>
      group.docs.map((doc) => ({
        distance: group.distance,
        doc,
        score: getScore(doc) + getTribeDistanceBonus({ distance: group.distance, scoreField }),
      })),
    )
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.distance - right.distance ||
        String(left.doc.id).localeCompare(String(right.doc.id), 'en'),
    )

  return {
    docs: ranked.slice(start, start + limit),
    hasNextPage: start + limit < Math.min(totalDocs, TRIBE_FEED_MAX_WINDOW),
    limit,
    page,
    totalDocs,
  }
}

const publishedWhere: Where = {
  _status: {
    equals: 'published',
  },
}

/** The tribe detail list filters, widened to a set of tribes. */
const buildTribeWhere = (collection: TribeRankedSlug, ids: string[]): Where => {
  switch (collection) {
    case 'companies':
      return {
        and: [{ identity: { in: ids } }, publishedWhere, { isPrivate: { not_equals: true } }],
      }
    case 'jobs':
      return { and: [{ companyIdentityId: { in: ids } }, publishedWhere] }
    case 'products':
      return { and: [{ companyIdentityId: { in: ids } }, publishedWhere, activeListingWhere(new Date())] }
    case 'startups':
      return { and: [{ identity: { in: ids } }, publishedWhere] }
    case 'posts':
      return { and: [{ 'company.identity': { in: ids } }, publishedWhere] }
  }
}

export const findTribeRankedDocs = async <TSlug extends TribeRankedSlug & CollectionSlug>({
  args,
  collection,
  getScore,
  req,
  scoreField,
}: {
  args: TribeFeedArgs
  collection: TSlug
  getScore: (doc: DataFromCollectionSlug<TSlug>) => number
  req: PayloadRequest
  scoreField: TribeScoreField
}): Promise<TribeRankedPage<DataFromCollectionSlug<TSlug>>> => {
  const { limit, page, window } = getTribeFeedWindow(args)
  const tribeGroups = groupTribesByDistance(args.tribes)

  if (window > TRIBE_FEED_MAX_WINDOW || !tribeGroups.length) {
    return { docs: [], hasNextPage: false, limit, page, totalDocs: 0 }
  }

  const groups = await Promise.all(
    tribeGroups.map(async (group) => {
      const result = await req.payload.find({
        collection,
        depth: 0,
        draft: false,
        limit: window,
        overrideAccess: false,
        req,
        sort: [`-${scoreField}`, 'id'],
        where: buildTribeWhere(collection, group.ids),
      })

      return {
        distance: group.distance,
        docs: result.docs,
        totalDocs: result.totalDocs,
      }
    }),
  )

  return rankTribeGroups({ getScore, groups, limit, page, scoreField })
}
