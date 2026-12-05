import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runAiRepostCycle } from '@/ai/reposts/run'
import { isSameStoryTitle } from '@/ai/reposts/duplicates'
import { discoverBatchRepostPlans, discoverFallbackPosts } from '@/ai/reposts/utils'
import { createRepostFixture } from './ai/utils'

vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('payload')>()),
  createLocalReq: vi.fn(),
}))
vi.mock('@/ai/reposts/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ai/reposts/utils')>()),
  discoverBatchRepostPlans: vi.fn(),
  discoverFallbackPosts: vi.fn(),
}))

// Pairs taken from duplicate AI reposts that reached production in August 2026.
const sameStories: Array<[string, string, string]> = [
  [
    'Storylines',
    'Storylines partners with Giostar on regenerative medicine at sea',
    'Storylines Announces Regenerative-Medicine Partnership for MV Narrative',
  ],
  [
    'The Bad Crypto Podcast',
    'The Bad Crypto Podcast Covers an $88 Million Bitcoin Theft in Episode 813',
    'The Bad Crypto Podcast Examines an $88 Million Bitcoin Theft',
  ],
  [
    'Storylines',
    'Storylines Expands MV Narrative Residences with 50% Co-Ownership',
    'Storylines Introduces 50% Co-Ownership for Residences at Sea',
  ],
  [
    'Saffron Finance',
    'Saffron Finance Explains Its Fixed-Yield Protocol',
    'Saffron Finance Presents Its Fixed-Yield DeFi Protocol',
  ],
  ['The Bad Crypto Podcast', 'AI Produces Bad Crypto', 'AI Produces Bad Crypto'],
]

const differentStories: Array<[string, string, string]> = [
  [
    'Storylines',
    'Storylines Introduces Five New MV Narrative Floor Plans',
    'Storylines Announces Regenerative-Medicine Partnership for MV Narrative',
  ],
  [
    'The Bad Crypto Podcast',
    'The Bad Crypto Podcast Explores AI, Web4, and Cryptocurrency',
    'The Bad Crypto Podcast Examines AI and Crypto’s Next Phase',
  ],
  ['SunDanzer Refrigeration', 'SunDanzer Introduces New Products', 'SunDanzer Introduces New Freezers'],
  ['Atlas Yachts', 'Atlas Yachts update', 'Atlas Yachts news'],
]

describe('AI repost duplicate stories', () => {
  beforeEach(() => vi.stubEnv('CHATGPT_KEY', 'unit-test-key-no-network'))
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it.each(sameStories)('treats two %s titles about one story as the same story', (companyName, left, right) => {
    expect(isSameStoryTitle({ companyName, left, right })).toBe(true)
  })

  it.each(differentStories)('keeps two %s titles about different stories apart', (companyName, left, right) => {
    expect(isSameStoryTitle({ companyName, left, right })).toBe(false)
  })

  it('does not publish a story the company already has under another URL', async () => {
    const fixture = createRepostFixture()
    vi.mocked(discoverBatchRepostPlans).mockResolvedValueOnce(fixture.plans).mockResolvedValueOnce(
      fixture.plans.map((plan) => ({
        ...plan,
        candidate: { ...plan.candidate, url: 'https://news.example/listing' },
        decision: {
          ...plan.decision,
          title: 'Company shares the fixture article',
          url: 'https://news.example/listing',
        },
      })),
    )
    await runAiRepostCycle({ payload: fixture.payload })
    await runAiRepostCycle({ payload: fixture.payload })
    expect(fixture.posts.map((post) => post.repost)).toEqual(['https://news.example/article'])
  })

  it('publishes one fallback post when the fallback returns one story twice', async () => {
    const fixture = createRepostFixture()
    const [plan] = fixture.plans
    vi.mocked(discoverBatchRepostPlans).mockResolvedValue([])
    vi.mocked(discoverFallbackPosts).mockResolvedValue([
      { ...plan, isFallback: true },
      {
        ...plan,
        isFallback: true,
        candidate: { ...plan.candidate, url: 'https://news.example/other-copy' },
        decision: { ...plan.decision, title: 'The fixture article', url: 'https://news.example/other-copy' },
      },
    ])
    await runAiRepostCycle({ payload: fixture.payload })
    expect(fixture.posts).toHaveLength(1)
  })
})
