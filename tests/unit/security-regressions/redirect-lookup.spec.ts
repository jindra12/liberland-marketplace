import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PayloadRedirects } from '@/components/PayloadRedirects'

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  notFound: vi.fn(),
  redirect: vi.fn(),
}))

vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('payload', () => ({ getPayload: async () => ({ find: mocks.find }) }))
vi.mock('next/navigation', () => ({ notFound: mocks.notFound, redirect: mocks.redirect }))

describe('Page redirects', () => {
  beforeEach(() => {
    mocks.find.mockReset()
  })

  it('reads only the redirect of the requested path', async () => {
    mocks.find.mockResolvedValue({ docs: [{ from: '/old', to: { url: '/new' } }] })

    await PayloadRedirects({ disableNotFound: true, url: '/old' })

    expect(mocks.find).toHaveBeenCalledOnce()
    expect(mocks.find).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'redirects',
        limit: 1,
        where: { from: { equals: '/old' } },
      }),
    )
    expect(mocks.redirect).toHaveBeenCalledWith('/new')
  })

  it('answers not found when no redirect starts at the path', async () => {
    mocks.find.mockResolvedValue({ docs: [] })

    await PayloadRedirects({ url: '/missing' })

    expect(mocks.notFound).toHaveBeenCalledOnce()
  })
})
