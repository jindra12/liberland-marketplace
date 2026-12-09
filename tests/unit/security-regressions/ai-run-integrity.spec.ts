import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runAiRepostCycle } from '@/ai/reposts/run'
import { createRepostFixture } from './ai/utils'
import { discoverBatchRepostPlans, discoverFallbackPosts } from '@/ai/reposts/utils'
import { TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'

vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('payload')>()),
  createLocalReq: vi.fn(),
}))
vi.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
}))
vi.mock('@/ai/reposts/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ai/reposts/utils')>()),
  discoverBatchRepostPlans: vi.fn(),
  discoverFallbackPosts: vi.fn(),
}))

describe('AI repost run integrity', () => {
  beforeEach(() => vi.stubEnv('CHATGPT_KEY', 'unit-test-key-no-network'))
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('does not automatically publish a model candidate that explicitly reports attribution concerns', async () => {
    const fixture = createRepostFixture()
    vi.mocked(discoverBatchRepostPlans).mockResolvedValue(
      fixture.plans.map((plan) => ({
        ...plan,
        decision: { ...plan.decision, concernFlags: ['company_attribution_uncertain'] },
      })),
    )
    await runAiRepostCycle({ payload: fixture.payload })
    expect(fixture.posts).toHaveLength(0)
  })

  it('ignores a model-selected company outside the eligible company list', async () => {
    const fixture = createRepostFixture()
    vi.mocked(discoverBatchRepostPlans).mockResolvedValue(
      fixture.plans.map((plan) => ({ ...plan, companyId: 'not-in-the-eligible-batch' })),
    )
    await runAiRepostCycle({ payload: fixture.payload })
    expect(fixture.posts).toHaveLength(0)
  })

  it('applies publication concern checks to the unrestricted fallback too', async () => {
    const fixture = createRepostFixture()
    vi.mocked(discoverBatchRepostPlans).mockResolvedValue([])
    vi.mocked(discoverFallbackPosts).mockResolvedValue(
      fixture.plans.map((plan) => ({
        ...plan,
        decision: { ...plan.decision, concernFlags: ['unsupported_claim'] },
      })),
    )
    await runAiRepostCycle({ payload: fixture.payload })
    expect(fixture.posts).toHaveLength(0)
  })

  it('still uploads a safe public image for a publishable article', async () => {
    const fixture = createRepostFixture('https://news.example/image.svg')
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(
            '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" /></svg>',
            { headers: { 'content-type': 'image/svg+xml' } },
          ),
        ),
    )
    await runAiRepostCycle({ payload: fixture.payload })
    expect(fixture.payload.create).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'media' }),
    )
    expect(fixture.posts).toHaveLength(1)
  })

  it('gives every uploaded image its own file name', async () => {
    const fixture = createRepostFixture('https://news.example/image.svg')
    const [plan] = fixture.plans
    vi.mocked(discoverBatchRepostPlans).mockResolvedValue([
      plan,
      {
        ...plan,
        candidate: {
          ...plan.candidate,
          title: 'Company opens a second warehouse in Lisbon',
          url: 'https://news.example/second-article',
        },
        decision: {
          ...plan.decision,
          title: 'Company opens a second warehouse in Lisbon',
          url: 'https://news.example/second-article',
        },
      },
    ])
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockImplementation(
          async () =>
            new Response(
              '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" /></svg>',
              { headers: { 'content-type': 'image/svg+xml' } },
            ),
        ),
    )
    await runAiRepostCycle({ payload: fixture.payload })
    const fileNames = fixture.payload.create.mock.calls
      .filter(([options]) => options.collection === 'media')
      .map(([options]) => options.file?.name)
    expect(fixture.posts).toHaveLength(2)
    expect(fileNames).toHaveLength(2)
    expect(new Set(fileNames).size).toBe(2)
  })

  it('does not publish the same company article again on the next scan', async () => {
    const fixture = createRepostFixture()
    await runAiRepostCycle({ payload: fixture.payload })
    await runAiRepostCycle({ payload: fixture.payload })
    expect(fixture.posts).toHaveLength(1)
  })

  it('does not duplicate publishing when cron and an administrator start overlapping runs', async () => {
    const fixture = createRepostFixture()
    await Promise.all([
      runAiRepostCycle({ payload: fixture.payload }),
      runAiRepostCycle({ payload: fixture.payload }),
    ])
    expect(fixture.posts).toHaveLength(1)
  })

  it('still publishes the fallback when a batch discovery request fails', async () => {
    const fixture = createRepostFixture()
    vi.mocked(discoverBatchRepostPlans).mockRejectedValue(
      new Error('Timed out while discovering social candidates.'),
    )
    vi.mocked(discoverFallbackPosts).mockResolvedValue(
      fixture.plans.map((plan) => ({ ...plan, isFallback: true })),
    )
    const result = await runAiRepostCycle({ payload: fixture.payload })
    expect(fixture.posts).toHaveLength(1)
    expect(result).toMatchObject({ created: 1, failedDiscoveries: 1 })
  })

  it('fits a model title longer than the post title field instead of failing the run', async () => {
    const fixture = createRepostFixture()
    const title =
      'Company Announces a Multi-Year Partnership With Regional Energy Cooperatives to Deploy Rooftop Solar Water Heating'
    vi.mocked(discoverBatchRepostPlans).mockResolvedValue(
      fixture.plans.map((plan) => ({ ...plan, decision: { ...plan.decision, title } })),
    )
    await runAiRepostCycle({ payload: fixture.payload })
    expect(fixture.posts).toHaveLength(1)
    expect(fixture.posts[0]?.title.length).toBeLessThanOrEqual(TEXT_INPUT_MAX_LENGTH)
    expect(fixture.posts[0]?.title).toMatch(/^Company Announces a Multi-Year Partnership/)
  })

  it('does not fetch a loopback image URL returned with an otherwise public article', async () => {
    const fixture = createRepostFixture('http://127.0.0.1/private-image')
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
        headers: { 'content-type': 'image/svg+xml' },
      }),
    )
    vi.stubGlobal('fetch', fetch)
    await runAiRepostCycle({ payload: fixture.payload })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not upload an image returned after a redirect into a private network', async () => {
    const fixture = createRepostFixture('https://news.example/image')
    const response = new Response(null, {
      status: 302,
      headers: { location: 'http://127.0.0.1/private-image' },
    })
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(response))
    await runAiRepostCycle({ payload: fixture.payload })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fixture.payload.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'media' }),
    )
  })
})
