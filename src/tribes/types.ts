import type { TRIBE_DISTANCE_BONUS } from './constants'

export type TribeDistance = {
  distance: number
  id: string
}

export type TribeRankedSlug = 'companies' | 'jobs' | 'posts' | 'products' | 'startups'

export type TribeScoreField = keyof typeof TRIBE_DISTANCE_BONUS

export type TribeRankedGroup<TDoc> = {
  distance: number
  docs: TDoc[]
  totalDocs: number
}

export type TribeRankedItem<TDoc> = {
  distance: number
  doc: TDoc
  score: number
}

export type TribeRankedPage<TDoc> = {
  docs: TribeRankedItem<TDoc>[]
  hasNextPage: boolean
  limit: number
  page: number
  totalDocs: number
}

export type TribeFeedArgs = {
  limit?: number | null
  page?: number | null
  tribes: TribeDistance[]
}
