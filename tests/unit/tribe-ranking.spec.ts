import { afterEach, describe, expect, it } from 'vitest'

import { getAiRepostRecentWindowMs } from '@/ai/reposts/utils'
import { calculateHotScore } from '@/ranking/utils'
import { computeHotScore } from '@/collections/Posts/hooks/computeHotScore'
import { ValidationError, type CollectionBeforeChangeHook } from 'payload'
import { mock } from 'vitest-mock-extended'
import {
  TRIBE_FEED_MAX_LIMIT,
  TRIBE_FEED_MAX_WINDOW,
  TRIBE_NETWORK_MAX_SIZE,
} from '@/tribes/constants'
import {
  getTribeDistanceBonus,
  getTribeFeedWindow,
  groupTribesByDistance,
  rankTribeGroups,
} from '@/tribes/utils'

type RankedDoc = {
  id: string
  score: number
}

const DAY_MS = 24 * 60 * 60 * 1000
const now = new Date('2026-12-04T12:00:00.000Z')
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS)

describe('calculateHotScore', () => {
  it('does not reward a future publication timestamp', () => {
    expect(calculateHotScore({ publishedAt: '2099-01-01', likeCount: 0 }, now)).toBe(
      calculateHotScore({ publishedAt: now, likeCount: 0 }, now),
    )
  })

  it('rejects publishing a future-dated post but permits a draft to schedule it', () => {
    const args = mock<Parameters<CollectionBeforeChangeHook>[0]>({
      data: { _status: 'published', publishedAt: '2099-01-01' },
    })
    expect(() => computeHotScore(args)).toThrow(ValidationError)
    expect(() =>
      computeHotScore({ ...args, data: { _status: 'draft', publishedAt: '2099-01-01' } }),
    ).not.toThrow()
  })
  it('ranks a newer post above an older one with the same likes', () => {
    expect(calculateHotScore({ likeCount: 3, publishedAt: daysAgo(0) })).toBeGreaterThan(
      calculateHotScore({ likeCount: 3, publishedAt: daysAgo(1) }),
    )
  })

  it('treats one doubling of likes as one day of freshness', () => {
    const fresh = calculateHotScore({ likeCount: 0, publishedAt: daysAgo(0) })
    const liked = calculateHotScore({ likeCount: 1, publishedAt: daysAgo(1) })

    expect(liked).toBeCloseTo(fresh, 10)
  })

  it('lets a much more liked older post outrank a fresh one', () => {
    expect(calculateHotScore({ likeCount: 15, publishedAt: daysAgo(2) })).toBeGreaterThan(
      calculateHotScore({ likeCount: 0, publishedAt: daysAgo(0) }),
    )
  })

  it('falls back to createdAt when the post has no publish date', () => {
    expect(calculateHotScore({ createdAt: daysAgo(1), likeCount: 0 })).toBe(
      calculateHotScore({ likeCount: 0, publishedAt: daysAgo(1) }),
    )
  })
})

describe('tribe distance ranking', () => {
  it('keeps tied documents in ID order across differently ordered page windows', () => {
    const rank = (ids: string[], page: number) =>
      rankTribeGroups({
        getScore: (doc: RankedDoc) => doc.score,
        groups: [{ distance: 0, docs: ids.map((id) => ({ id, score: 1 })), totalDocs: 3 }],
        limit: 1,
        page,
        scoreField: 'hotScore',
      })
    expect(rank(['b', 'a'], 1).docs.map((item) => item.doc.id)).toEqual(['a'])
    expect(rank(['c', 'b', 'a'], 2).docs.map((item) => item.doc.id)).toEqual(['b'])
    expect(rank(['b', 'a', 'c'], 3).docs.map((item) => item.doc.id)).toEqual(['c'])
  })
  it('halves the bonus with every hop away from the tribe', () => {
    expect(getTribeDistanceBonus({ distance: 0, scoreField: 'hotScore' })).toBe(2)
    expect(getTribeDistanceBonus({ distance: 1, scoreField: 'hotScore' })).toBe(1)
    expect(getTribeDistanceBonus({ distance: 2, scoreField: 'hotScore' })).toBe(0.5)
  })

  it('keeps each tribe at its nearest valid distance and drops malformed entries', () => {
    expect(
      groupTribesByDistance([
        { distance: 1, id: 'neighbour' },
        { distance: 0, id: 'home' },
        { distance: 1, id: 'home' },
        { distance: 9, id: 'too-far' },
        { distance: -1, id: 'negative' },
        { distance: 0, id: '' },
      ]),
    ).toEqual([
      { distance: 0, ids: ['home'] },
      { distance: 1, ids: ['neighbour'] },
    ])
  })

  it('refuses networks larger than the cap', () => {
    const tribes = Array.from({ length: TRIBE_NETWORK_MAX_SIZE + 1 }, (_, index) => ({
      distance: 1,
      id: `tribe-${index}`,
    }))

    expect(() => groupTribesByDistance(tribes)).toThrow()
  })

  it('caps the page size and starts paging at 1', () => {
    expect(getTribeFeedWindow({ limit: 500, page: 0 })).toEqual({
      limit: TRIBE_FEED_MAX_LIMIT,
      page: 1,
      window: TRIBE_FEED_MAX_LIMIT,
    })
  })

  it('merges groups by score plus distance bonus and pages through the merged order', () => {
    const groups = [
      {
        distance: 0,
        docs: [
          { id: 'home-a', score: 10 },
          { id: 'home-b', score: 7 },
        ],
        totalDocs: 2,
      },
      {
        distance: 1,
        docs: [
          { id: 'near-a', score: 12 },
          { id: 'near-b', score: 10 },
          { id: 'near-c', score: 1 },
        ],
        totalDocs: 3,
      },
    ]
    const rank = (page: number) =>
      rankTribeGroups<RankedDoc>({
        getScore: (doc) => doc.score,
        groups,
        limit: 2,
        page,
        scoreField: 'hotScore',
      })

    expect(rank(1).docs.map((item) => [item.doc.id, item.score])).toEqual([
      ['near-a', 13],
      ['home-a', 12],
    ])
    expect(rank(2).docs.map((item) => item.doc.id)).toEqual(['near-b', 'home-b'])
    expect(rank(2).hasNextPage).toBe(true)
    expect(rank(3).docs.map((item) => item.doc.id)).toEqual(['near-c'])
    expect(rank(3)).toMatchObject({ hasNextPage: false, totalDocs: 5 })
  })

  it('puts the nearer tribe first when scores tie', () => {
    const ranked = rankTribeGroups<RankedDoc>({
      getScore: (doc) => doc.score,
      groups: [
        { distance: 1, docs: [{ id: 'near', score: 2 }], totalDocs: 1 },
        { distance: 0, docs: [{ id: 'home', score: 1 }], totalDocs: 1 },
      ],
      limit: 2,
      page: 1,
      scoreField: 'hotScore',
    })

    expect(ranked.docs.map((item) => item.doc.id)).toEqual(['home', 'near'])
  })

  it('stops offering pages past the ranking window', () => {
    const ranked = rankTribeGroups<RankedDoc>({
      getScore: (doc) => doc.score,
      groups: [{ distance: 0, docs: [], totalDocs: TRIBE_FEED_MAX_WINDOW * 2 }],
      limit: TRIBE_FEED_MAX_LIMIT,
      page: TRIBE_FEED_MAX_WINDOW / TRIBE_FEED_MAX_LIMIT,
      scoreField: 'hotScore',
    })

    expect(ranked.hasNextPage).toBe(false)
  })
})

describe('AI repost recency window', () => {
  const original = process.env.AI_REPOST_REFRESH_INTERVAL_SECONDS

  afterEach(() => {
    if (original === undefined) {
      delete process.env.AI_REPOST_REFRESH_INTERVAL_SECONDS
    } else {
      process.env.AI_REPOST_REFRESH_INTERVAL_SECONDS = original
    }
  })

  it('matches the cron refresh interval', () => {
    process.env.AI_REPOST_REFRESH_INTERVAL_SECONDS = '3600'

    expect(getAiRepostRecentWindowMs()).toBe(60 * 60 * 1000)
  })

  it('defaults to the cron default of 24 hours', () => {
    delete process.env.AI_REPOST_REFRESH_INTERVAL_SECONDS

    expect(getAiRepostRecentWindowMs()).toBe(DAY_MS)
  })
})
