import { describe, expect, it } from 'vitest'

import { calculateContentRankScore } from '@/hooks/computeContentRanking'

describe('content ranking dates', () => {
  const now = new Date('2026-04-16T12:00:00.000Z')
  const signals = { completenessScore: 4, likeCount: 2, now }
  const future = '2027-04-16T12:00:00.000Z'

  it.each(['createdAt', 'publishedAt', 'updatedAt', 'lastLikeAt'])(
    'does not raise the score for a %s that has not come yet',
    (field) => {
      expect(calculateContentRankScore({ ...signals, [field]: future })).toBe(
        calculateContentRankScore(signals),
      )
    },
  )

  it('uses the next date when the first one lies in the future', () => {
    const createdAt = '2026-04-15T12:00:00.000Z'
    expect(calculateContentRankScore({ ...signals, createdAt, publishedAt: future })).toBe(
      calculateContentRankScore({ ...signals, createdAt }),
    )
  })

  it('still ranks a backdated listing by the age it states', () => {
    const recent = calculateContentRankScore({ ...signals, publishedAt: '2026-04-16T11:00:00.000Z' })
    const backdated = calculateContentRankScore({ ...signals, publishedAt: '2025-04-16T12:00:00.000Z' })
    expect(recent).toBeGreaterThan(backdated)
  })
})
