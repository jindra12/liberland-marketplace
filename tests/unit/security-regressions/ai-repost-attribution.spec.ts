import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runAiRepostCycle } from '@/ai/reposts/run'
import type { AiRepostBatchResult } from '@/ai/reposts/types'
import { discoverBatchRepostPlans, discoverFallbackPosts } from '@/ai/reposts/utils'
import { createFixtureCompany, createRepostFixture } from './ai/utils'

vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('payload')>()),
  createLocalReq: vi.fn(),
}))
vi.mock('@/ai/reposts/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ai/reposts/utils')>()),
  discoverBatchRepostPlans: vi.fn(),
  discoverFallbackPosts: vi.fn(),
}))

/** A discovered result with the fetched page's title and description, attributed by the model to `companyId`. */
const createResult = ({
  companyId,
  description = '',
  isFallback = false,
  title,
  url,
}: {
  companyId: string
  description?: string
  isFallback?: boolean
  title: string
  url: string
}): AiRepostBatchResult => ({
  companyId,
  isFallback,
  candidate: {
    description,
    imageURL: null,
    publishedAtISO: new Date().toISOString(),
    title,
    url,
  },
  decision: {
    companyId,
    concernFlags: [],
    description: 'A model-written summary of the story.',
    qualityScore: 90,
    reason: 'The model attributed the story to this company.',
    shouldRepost: true,
    title,
    url,
  },
})

const urbanfloArticle = {
  description: 'Urbanflo designs solar water heaters for multi-unit residential buildings.',
  title: 'Urbanflo | Solar hot water for apartment buildings',
  url: 'https://urbanflo.co/blog/solar-hot-water-for-apartments',
}

// Stories that reached production under unrelated companies in 2026.
const misattributedStories: Array<{
  company: { name: string; website: string }
  description: string
  isFallback: boolean
  title: string
  url: string
}> = [
  {
    company: { name: 'Saffron Finance', website: 'https://saffron.finance' },
    isFallback: true,
    ...urbanfloArticle,
  },
  {
    company: { name: 'Sacred Heart Cardiac Centre', website: 'https://sacredheartcardiac.example' },
    isFallback: true,
    ...urbanfloArticle,
  },
  {
    company: { name: 'Social Change Platforms', website: 'https://socialchangeplatforms.example' },
    isFallback: true,
    ...urbanfloArticle,
  },
  {
    company: { name: 'LuxTag', website: 'https://luxtag.io' },
    description: 'The Jungle Coffee. 2,431 likes. Specialty coffee roasters.',
    isFallback: false,
    title: 'The Jungle Coffee opens a second roastery',
    url: 'https://www.facebook.com/thejunglecoffee/posts/1029',
  },
  {
    company: { name: 'Sólides', website: 'https://solides.com.br' },
    description: 'Joel and John cover an $88 million bitcoin theft.',
    isFallback: false,
    title: 'An $88 Million Bitcoin Theft | The Bad Crypto Podcast Episode 813',
    url: 'https://www.youtube.com/watch?v=b4dcrypt0',
  },
]

describe('AI repost company attribution', () => {
  beforeEach(() => vi.stubEnv('CHATGPT_KEY', 'unit-test-key-no-network'))
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it.each(misattributedStories)(
    'does not publish $url under $company.name',
    async ({ company, description, isFallback, title, url }) => {
      const fixture = createRepostFixture(null, [createFixtureCompany({ id: 'target', ...company })])
      const result = createResult({ companyId: 'target', description, isFallback, title, url })
      vi.mocked(discoverBatchRepostPlans).mockResolvedValue(isFallback ? [] : [result])
      vi.mocked(discoverFallbackPosts).mockResolvedValue(isFallback ? [result] : [])
      await runAiRepostCycle({ payload: fixture.payload })
      expect(fixture.posts).toHaveLength(0)
    },
  )

  it("publishes from a company's own website and news publishers, and holds open platforms for review", async () => {
    const fixture = createRepostFixture(null, [
      createFixtureCompany({ id: 'luxtag', name: 'LuxTag', website: 'https://luxtag.io' }),
      createFixtureCompany({
        id: 'bad-crypto',
        name: 'The Bad Crypto Podcast',
        website: 'https://badcryptopodcast.com',
      }),
      createFixtureCompany({ id: 'solides', name: 'Sólides', website: 'https://solides.com.br' }),
      createFixtureCompany({
        id: 'qi-yoga',
        name: 'Qi Yoga Life Inc',
        website: 'https://www.qiyogalife.com',
      }),
    ])
    const ownWebsite = createResult({
      companyId: 'luxtag',
      title: 'Anchoring product certificates on chain',
      url: 'https://blog.luxtag.io/anchoring-product-certificates',
    })
    const ownSocialHandle = createResult({
      companyId: 'bad-crypto',
      title: 'X',
      url: 'https://x.com/BadCryptoPodcast/status/1866001',
    })
    const newsNamingTheCompany = createResult({
      companyId: 'solides',
      title: 'Brazil’s Sólides raises funding for its HR software',
      url: 'https://www.reuters.com/technology/brazils-solides-raises-funding-2026-12-01/',
    })
    const socialPostNamingTheBrand = createResult({
      companyId: 'qi-yoga',
      title: 'Qi Yoga Life on Instagram: "Spring retreat dates are out"',
      url: 'https://www.instagram.com/p/C0ffeeRetreat/',
    })
    const anotherCompanysStory = createResult({
      companyId: 'solides',
      description: 'Joel and John cover an $88 million bitcoin theft.',
      title: 'An $88 Million Bitcoin Theft | The Bad Crypto Podcast Episode 813',
      url: 'https://www.youtube.com/watch?v=b4dcrypt0',
    })
    vi.mocked(discoverBatchRepostPlans).mockResolvedValue([
      ownWebsite,
      ownSocialHandle,
      newsNamingTheCompany,
      socialPostNamingTheBrand,
      anotherCompanysStory,
    ])
    const result = await runAiRepostCycle({ payload: fixture.payload })
    expect(fixture.posts.map((post) => post.repost).sort()).toEqual(
      [ownWebsite, newsNamingTheCompany].map(({ candidate }) => candidate.url).sort(),
    )
    expect(result.created).toBe(2)
    // An administrator can submit these to `publish_ai_reposts` as they are.
    expect(result.heldForReview).toEqual(
      [ownSocialHandle, socialPostNamingTheBrand].map(({ candidate, companyId, decision }) => ({
        companyId,
        description: decision.description,
        publishedAt: candidate.publishedAtISO,
        title: decision.title,
        url: candidate.url,
      })),
    )
  })

  it('holds a fallback result from an unlisted site that only mentions the company', async () => {
    const fixture = createRepostFixture(null, [
      createFixtureCompany({ id: 'luxtag', name: 'LuxTag', website: 'https://luxtag.io' }),
    ])
    const mention = createResult({
      companyId: 'luxtag',
      isFallback: true,
      title: 'LuxTag announcement',
      url: 'https://press.example/luxtag-announcement',
    })
    vi.mocked(discoverBatchRepostPlans).mockResolvedValue([])
    vi.mocked(discoverFallbackPosts).mockResolvedValue([mention])
    const result = await runAiRepostCycle({ payload: fixture.payload })
    expect(fixture.posts).toHaveLength(0)
    expect(result.heldForReview.map((item) => item.url)).toEqual([mention.candidate.url])
  })
})
