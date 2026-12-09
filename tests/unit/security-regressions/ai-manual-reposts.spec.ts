import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'
import { APIError, type Payload, type PayloadRequest } from 'payload'

import type { User } from '@/payload-types'
import { publishManualAiReposts } from '@/ai/reposts/manual'
import type { ManualAiRepostItem } from '@/ai/reposts/types'
import { MANUAL_AI_REPOST_MAX_ITEMS } from '@/ai/reposts/constants'
import { createFixtureCompany, createRepostFixture } from './ai/utils'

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

const DAY_MS = 24 * 60 * 60 * 1000

const acme = createFixtureCompany({
  id: 'acme',
  name: 'Acme Robotics',
  website: 'https://acme.example',
})

type Page = { description: string; publishedAt: string | null; title: string }

const toHTML = (page: Page): string =>
  [
    '<!doctype html><html><head>',
    `<title>${page.title}</title>`,
    `<meta property="og:title" content="${page.title}">`,
    `<meta property="og:description" content="${page.description}">`,
    page.publishedAt ? `<meta property="article:published_time" content="${page.publishedAt}">` : '',
    '</head><body></body></html>',
  ].join('')

/** Serves the given pages by URL; any other URL is a 404. */
const servePages = (pages: Record<string, Page>) => {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : input.toString()
    const page = pages[url]

    return page
      ? new Response(toHTML(page), { headers: { 'content-type': 'text/html; charset=utf-8' } })
      : new Response('Not found', { status: 404 })
  })

  vi.stubGlobal('fetch', fetchMock)

  return fetchMock
}

const createAdminRequest = (payload: Payload, role: User['role'] = ['admin']): PayloadRequest =>
  Object.assign(mock<PayloadRequest>(), {
    payload,
    user: Object.assign(mock<User>(), { collection: 'users' as const, id: 'admin', role }),
  })

const recentArticle: Page = {
  description: 'Acme Robotics opens a factory in Brno.',
  publishedAt: new Date(Date.now() - DAY_MS).toISOString(),
  title: 'Acme Robotics opens a factory in Brno',
}

const item = (overrides: Partial<ManualAiRepostItem> = {}): ManualAiRepostItem => ({
  companyId: 'acme',
  description: 'Acme Robotics opened a 5,000 m2 factory in Brno that will build warehouse robots.',
  publishedAt: null,
  title: 'Acme Robotics opens a factory in Brno',
  url: 'https://acme.example/news/brno-factory',
  ...overrides,
})

describe('manual AI reposts', () => {
  beforeEach(() => vi.stubEnv('CHATGPT_KEY', 'unit-test-key-no-network'))
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('refuses callers who are not administrators', async () => {
    const fixture = createRepostFixture(null, [acme])
    const req = createAdminRequest(fixture.payload, ['user'])

    await expect(publishManualAiReposts({ items: [item()], req })).rejects.toBeInstanceOf(APIError)
    expect(fixture.posts).toHaveLength(0)
  })

  it('publishes a recent article on the company website as the bot, with the submitted title and summary', async () => {
    const fixture = createRepostFixture(null, [acme])
    servePages({ 'https://acme.example/news/brno-factory': recentArticle })

    const outcomes = await publishManualAiReposts({
      items: [item()],
      req: createAdminRequest(fixture.payload),
    })

    expect(outcomes).toEqual([
      expect.objectContaining({ postId: 'post-0', reason: null, status: 'created' }),
    ])
    expect(fixture.payload.create).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'posts',
        data: expect.objectContaining({
          company: 'acme',
          content: item().description,
          createdBy: 'bot',
          repost: 'https://acme.example/news/brno-factory',
          title: item().title,
        }),
      }),
    )
  })

  it('skips a source outside the allowed domains without fetching it', async () => {
    const fixture = createRepostFixture(null, [acme])
    const fetchMock = servePages({})

    const outcomes = await publishManualAiReposts({
      items: [item({ url: 'https://random-blog.example/acme' })],
      req: createAdminRequest(fixture.payload),
    })

    expect(outcomes[0]).toMatchObject({ reason: 'source-not-allowed', status: 'skipped' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(fixture.posts).toHaveLength(0)
  })

  it('skips a page published before the window', async () => {
    const fixture = createRepostFixture(null, [acme])
    servePages({
      'https://acme.example/news/brno-factory': {
        ...recentArticle,
        publishedAt: new Date(Date.now() - 30 * DAY_MS).toISOString(),
      },
    })

    const outcomes = await publishManualAiReposts({
      items: [item()],
      maxAgeDays: 7,
      req: createAdminRequest(fixture.payload),
    })

    expect(outcomes[0]).toMatchObject({ reason: 'too-old', status: 'skipped' })
  })

  it('uses the submitted date only when the page has none', async () => {
    const fixture = createRepostFixture(null, [acme])
    servePages({ 'https://acme.example/news/brno-factory': { ...recentArticle, publishedAt: null } })
    const req = createAdminRequest(fixture.payload)

    const undated = await publishManualAiReposts({ items: [item()], req })
    const dated = await publishManualAiReposts({
      items: [item({ publishedAt: new Date(Date.now() - DAY_MS).toISOString() })],
      req,
    })

    expect(undated[0]).toMatchObject({ reason: 'undated', status: 'skipped' })
    expect(dated[0]).toMatchObject({ status: 'created' })
  })

  it('does not let a submitted date override an old page date', async () => {
    const fixture = createRepostFixture(null, [acme])
    servePages({
      'https://acme.example/news/brno-factory': {
        ...recentArticle,
        publishedAt: new Date(Date.now() - 30 * DAY_MS).toISOString(),
      },
    })

    const outcomes = await publishManualAiReposts({
      items: [item({ publishedAt: new Date().toISOString() })],
      req: createAdminRequest(fixture.payload),
    })

    expect(outcomes[0]).toMatchObject({ reason: 'too-old', status: 'skipped' })
  })

  it('skips a social post that does not name the company', async () => {
    const fixture = createRepostFixture(null, [acme])
    servePages({
      'https://x.com/someone/status/1': {
        description: 'We opened a new factory today.',
        publishedAt: recentArticle.publishedAt,
        title: 'Big news from our team',
      },
    })

    const outcomes = await publishManualAiReposts({
      items: [item({ url: 'https://x.com/someone/status/1' })],
      req: createAdminRequest(fixture.payload),
    })

    expect(outcomes[0]).toMatchObject({ reason: 'not-about-company', status: 'skipped' })
  })

  it('publishes a story only once, even when it is submitted twice', async () => {
    const fixture = createRepostFixture(null, [acme])
    servePages({ 'https://acme.example/news/brno-factory': recentArticle })

    const outcomes = await publishManualAiReposts({
      items: [item(), item()],
      req: createAdminRequest(fixture.payload),
    })

    expect(outcomes.map((outcome) => outcome.reason)).toEqual([null, 'duplicate'])
    expect(fixture.posts).toHaveLength(1)
  })

  it('respects companies that opted out of automatic posts, and unknown companies', async () => {
    const fixture = createRepostFixture(null, [{ ...acme, noAutoPost: true }])
    servePages({ 'https://acme.example/news/brno-factory': recentArticle })

    const outcomes = await publishManualAiReposts({
      items: [item(), item({ companyId: 'missing' })],
      req: createAdminRequest(fixture.payload),
    })

    expect(outcomes.map((outcome) => outcome.reason)).toEqual(['company-opted-out', 'company-not-found'])
    expect(fixture.posts).toHaveLength(0)
  })

  it('rejects oversized batches and out-of-range windows', async () => {
    const fixture = createRepostFixture(null, [acme])
    const req = createAdminRequest(fixture.payload)

    await expect(
      publishManualAiReposts({
        items: Array.from({ length: MANUAL_AI_REPOST_MAX_ITEMS + 1 }, () => item()),
        req,
      }),
    ).rejects.toBeInstanceOf(APIError)
    await expect(publishManualAiReposts({ items: [item()], maxAgeDays: 0, req })).rejects.toBeInstanceOf(
      APIError,
    )
  })
})
