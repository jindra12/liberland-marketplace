import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import { getPayload, type PaginatedDocs, type Payload } from 'payload'
import type { Company, Post, User } from '@/payload-types'
import { POST } from '@/app/api/share/route'
import { PUBLIC_TRANSFER_LIMIT, SHARED_LINKS_PER_HOUR } from '@/security/constants'

const { fetchPublicResource } = vi.hoisted(() => ({ fetchPublicResource: vi.fn() }))
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('payload')>()),
  getPayload: vi.fn(),
}))
vi.mock('@/app/api/share/security', () => ({ resolveSafeURL: async (url: string) => new URL(url) }))
vi.mock('@/security/utils', async (original) => ({
  ...(await original<typeof import('@/security/utils')>()),
  fetchPublicResource,
}))

const page = () => ({
  response: new Response(null, { headers: { 'content-type': 'text/html' } }),
  bytes: new TextEncoder().encode('<html><title>Fixture</title></html>').buffer,
})

const signIn = (id: string, role: 'admin' | 'user') => {
  const payload = mockDeep<Payload>()
  const company = mock<Company>({ id: 'company', name: 'Company', noAutoPost: false })
  payload.auth.mockResolvedValue(
    mock<Awaited<ReturnType<Payload['auth']>>>({
      user: mock<User & { collection: 'users' }>({ id, role: [role], bot: false, collection: 'users' }),
    }),
  )
  payload.find.mockResolvedValue(mock<PaginatedDocs<Company>>({ docs: [company], totalDocs: 1 }))
  payload.create.mockResolvedValue(mock<Post>({ id: 'post' }))
  vi.mocked(getPayload).mockResolvedValue(payload)
}

const share = () =>
  POST(
    new Request('https://backend.example/api/share?link=https://news.example/article', {
      method: 'POST',
    }),
  )

const statuses = async (count: number): Promise<number[]> =>
  (await Promise.all(Array.from({ length: count }, share))).map((response) => response.status)

describe('Shared link quota', () => {
  beforeEach(() => {
    fetchPublicResource.mockReset().mockImplementation(async () => page())
  })

  it('asks an account that shares too many links to retry later', async () => {
    signIn('seller', 'user')
    expect(new Set(await statuses(SHARED_LINKS_PER_HOUR))).toEqual(new Set([200]))
    const refused = await share()
    expect(refused.status).toBe(429)
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(await refused.json()).toMatchObject({ retryAfter: expect.any(Number) })
    expect(fetchPublicResource).toHaveBeenCalledTimes(SHARED_LINKS_PER_HOUR)
  })

  it('leaves administrators unlimited', async () => {
    signIn('admin', 'admin')
    expect(new Set(await statuses(SHARED_LINKS_PER_HOUR))).toEqual(new Set([200]))
    expect((await share()).status).toBe(200)
  })

  it('reads only a few pages of one account at a time', async () => {
    signIn('parallel', 'user')
    const active = { now: 0, most: 0 }
    fetchPublicResource.mockImplementation(async () => {
      active.now += 1
      active.most = Math.max(active.most, active.now)
      await new Promise((resolve) => setTimeout(resolve, 5))
      active.now -= 1
      return page()
    })
    expect(new Set(await statuses(20))).toEqual(new Set([200]))
    expect(active.most).toBe(PUBLIC_TRANSFER_LIMIT.runningPerCaller)
  })
})
