import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  discoverBatchRepostPlans,
  discoverFallbackPosts,
  isCandidateAboutCompany,
} from '@/ai/reposts/utils'
import type { AiRepostDiscoveryClient } from '@/ai/reposts/utils'
import { PUBLIC_FETCH_MAX_BYTES, PUBLIC_FETCH_TIMEOUT_MS } from '@/security/constants'
import { createDiscoveryClient } from './ai/utils'
vi.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '93.184.216.34', family: 4 }],
}))

describe('AI repost source boundaries', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each(['http://127.0.0.1/admin', 'http://169.254.169.254/latest/meta-data/'])(
    'does not fetch private infrastructure returned by the model: %s',
    async (url) => {
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(
          new Response('<html><title>Private service</title><body>Private content</body></html>'),
        )
      vi.stubGlobal('fetch', fetch)
      await discoverFallbackPosts({
        client: createDiscoveryClient(url),
        companies: [{ id: 'eligible-company', name: 'Eligible company' }],
      })
      expect(fetch).not.toHaveBeenCalled()
    },
  )

  it('bounds a stalled HTML body as well as the response headers', async () => {
    const deadline = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
    const startReading = vi.fn<() => void>()
    const reading = new Promise<void>((resolve) => startReading.mockImplementation(resolve))
    const response = new Response(
      new ReadableStream<Uint8Array>(
        {
          pull() {
            startReading()
          },
        },
        { highWaterMark: 0 },
      ),
      { headers: { 'content-type': 'text/html' } },
    )
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValue(response))
    const state = { finished: false }
    const scan = async () => {
      try {
        await discoverFallbackPosts({
          client: createDiscoveryClient('https://public-news.example/article'),
          companies: [{ id: 'eligible-company', name: 'Eligible company' }],
        })
      } finally {
        state.finished = true
      }
    }
    const work = scan()
    try {
      await reading
      deadline.abort(new DOMException('Deadline reached', 'TimeoutError'))
      await work
      expect(state.finished).toBe(true)
      expect(AbortSignal.timeout).toHaveBeenCalledWith(PUBLIC_FETCH_TIMEOUT_MS)
    } finally {
      deadline.abort()
      await work
    }
  })

  it("does not keep the model's own words for an unfetchable source outside the company website", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError('fetch failed')),
    )
    const results = await discoverFallbackPosts({
      client: createDiscoveryClient('https://urbanflo.co/blog/solar-hot-water-for-apartments', {
        title: 'Saffron Finance expands into solar water heating',
      }),
      companies: [
        { id: 'eligible-company', name: 'Saffron Finance', website: 'https://saffron.finance' },
      ],
    })
    // The company's own website stays usable even when its page cannot be fetched.
    expect(results.map((result) => result.candidate.url)).toEqual(['https://saffron.finance/'])
  })

  it.each([
    ['is unreachable', async () => Promise.reject(new TypeError('fetch failed'))],
    [
      'is larger than the fetch budget',
      async () =>
        new Response('x'.repeat(PUBLIC_FETCH_MAX_BYTES + 1), {
          headers: { 'content-type': 'text/html' },
        }),
    ],
  ])('keeps the other results of a batch when one source %s', async (_, failingSource) => {
    const publishedAt = new Date().toISOString()
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof globalThis.fetch>().mockImplementation(async (input) =>
        new Request(input).url.startsWith('https://broken-source.example/')
          ? failingSource()
          : new Response(
              `<html><head><title>Reachable Labs ships version 2</title><meta property="article:published_time" content="${publishedAt}"></head></html>`,
              { headers: { 'content-type': 'text/html' } },
            ),
      ),
    )
    const plan = {
      concernFlags: [],
      description: 'A recent company update.',
      qualityScore: 90,
      reason: 'Recent company update.',
      shouldRepost: true,
      title: 'Company update',
    }
    const client: AiRepostDiscoveryClient = {
      responses: {
        parse: async () => ({
          output_parsed: {
            items: [
              { ...plan, companyId: 'broken', url: 'https://broken-source.example/news' },
              { ...plan, companyId: 'reachable', url: 'https://reachable.example/news' },
            ],
          },
        }),
      },
    }
    const results = await discoverBatchRepostPlans({
      client,
      companies: [
        { id: 'broken', name: 'Broken Source', website: 'https://broken-source.example' },
        { id: 'reachable', name: 'Reachable Labs', website: 'https://reachable.example' },
      ],
    })
    expect(results.map((result) => result.companyId)).toEqual(['reachable'])
  })

  it.each([
    ['Acme Co., Ltd.', 'Acme opens a second office', true],
    ['The Acme s.r.o.', 'Acme opens a second office', true],
    ['Acme S.A.S. Works', 'Acme opens a second office', false],
    ['Acme S.A.S. Works', 'Acme S.A.S. Works opens a second office', true],
  ])('matches the company "%s" in the title "%s": %s', (name, title, expected) => {
    expect(
      isCandidateAboutCompany({
        candidate: {
          description: '',
          imageURL: null,
          publishedAtISO: null,
          title,
          url: 'https://www.reuters.com/news',
        },
        company: { id: 'acme', name },
      }),
    ).toBe(expected)
  })

  it('compares a company name with many legal forms without a noticeable delay', () => {
    const startedAt = performance.now()
    isCandidateAboutCompany({
      candidate: {
        description: '',
        imageURL: null,
        publishedAtISO: null,
        title: 'Acme opens a second office',
        url: 'https://www.reuters.com/news',
      },
      company: { id: 'acme', name: `Acme ${'S.A.S.A.S.A.S. '.repeat(12)}Works` },
    })
    expect(performance.now() - startedAt).toBeLessThan(500)
  })

  it.each([
    ['batch', discoverBatchRepostPlans],
    ['fallback', discoverFallbackPosts],
  ])('researches every company of a %s in its own request', async (_, discover) => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError('fetch failed')),
    )
    const plan = {
      concernFlags: [],
      description: 'A recent company update.',
      qualityScore: 99,
      reason: 'Recent company update.',
      shouldRepost: true,
      title: 'Company update',
      url: 'https://first.example/news',
    }
    const parse = vi.fn<AiRepostDiscoveryClient['responses']['parse']>(async () => ({
      output_parsed: {
        items: [
          { ...plan, companyId: 'first' },
          { ...plan, companyId: 'second', url: 'https://other.example/news' },
        ],
      },
    }))
    parse.mockRejectedValueOnce(new Error('Rate limit reached.'))
    await discover({
      client: { responses: { parse } },
      companies: [
        { id: 'first', name: 'First Works', website: 'https://first.example' },
        { id: 'second', name: 'Second Works', website: 'https://second.example' },
      ],
    })
    const prompts = parse.mock.calls.map(([body]) => String(body.input))
    expect(prompts).toHaveLength(2)
    expect(prompts.filter((prompt) => prompt.includes('First Works'))).toHaveLength(1)
    expect(prompts.filter((prompt) => prompt.includes('Second Works'))).toHaveLength(1)
    expect(prompts.some((prompt) => /First Works.*Second Works/.test(prompt))).toBe(false)
  })

  it("ignores a result that a company's research returns for another company", async () => {
    const publishedAt = new Date().toISOString()
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof globalThis.fetch>().mockImplementation(
        async () =>
          new Response(
            `<html><head><title>Second Works news</title><meta property="article:published_time" content="${publishedAt}"></head></html>`,
            { headers: { 'content-type': 'text/html' } },
          ),
      ),
    )
    const results = await discoverBatchRepostPlans({
      client: createDiscoveryClient('https://www.reuters.com/second-works', {
        companyId: 'second',
      }),
      companies: [{ id: 'first', name: 'First Works', website: 'https://first.example' }],
    })
    expect(results).toEqual([])
  })

  it('reports a failure when no company could be researched', async () => {
    const client: AiRepostDiscoveryClient = {
      responses: { parse: async () => Promise.reject(new Error('Rate limit reached.')) },
    }
    await expect(
      discoverBatchRepostPlans({
        client,
        companies: [
          { id: 'first', name: 'First Works' },
          { id: 'second', name: 'Second Works' },
        ],
      }),
    ).rejects.toThrow('Rate limit reached.')
  })
})
