import { beforeEach, describe, expect, it, vi } from 'vitest'

import { GET as getPagesSitemap } from '@/app/(frontend)/(sitemaps)/pages-sitemap.xml/route'
import { GET as getPostsSitemap } from '@/app/(frontend)/(sitemaps)/posts-sitemap.xml/route'

const mocks = vi.hoisted(() => ({ find: vi.fn() }))

vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('payload', () => ({ getPayload: async () => ({ find: mocks.find }) }))
vi.mock('next/cache', () => ({ unstable_cache: <T>(read: T): T => read }))

const createDoc = (slug: string) => ({ slug, updatedAt: '2026-01-01T00:00:00.000Z' })

describe('Content sitemaps', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://backend.example')
    mocks.find.mockReset()
    mocks.find.mockResolvedValue({
      docs: [createDoc('home'), createDoc('about-us'), createDoc('café <news> & more')],
    })
  })

  it('writes page addresses with an encoded slug', async () => {
    const text = await (await getPagesSitemap()).text()

    expect(text).toContain('<loc>https://backend.example/</loc>')
    expect(text).toContain('<loc>https://backend.example/about-us</loc>')
    expect(text).toContain(
      '<loc>https://backend.example/caf%C3%A9%20%3Cnews%3E%20%26%20more</loc>',
    )
    expect(text).not.toContain('<news>')
  })

  it('writes post addresses with an encoded slug', async () => {
    const text = await (await getPostsSitemap()).text()

    expect(text).toContain('<loc>https://backend.example/posts/about-us</loc>')
    expect(text).toContain(
      '<loc>https://backend.example/posts/caf%C3%A9%20%3Cnews%3E%20%26%20more</loc>',
    )
    expect(text).not.toContain('<news>')
  })
})
