import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import { NextRequest } from 'next/server'
import { redirect } from 'next/navigation'
import { getPayload, type Payload } from 'payload'
import type { User } from '@/payload-types'
import { GET } from '@/app/(frontend)/next/preview/route'

vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('next/headers', () => ({ draftMode: async () => ({ disable: vi.fn(), enable: vi.fn() }) }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('payload')>()),
  getPayload: vi.fn(),
}))

const preview = (path: string) => {
  const search = new URLSearchParams({
    collection: 'posts',
    path,
    previewSecret: 'preview-fixture',
    slug: 'fixture',
  })
  return GET(new NextRequest(`https://backend.example/next/preview?${search}`))
}

describe('Preview destinations', () => {
  beforeEach(() => {
    vi.stubEnv('PREVIEW_SECRET', 'preview-fixture')
    const payload = mockDeep<Payload>()
    payload.auth.mockResolvedValue(
      mock<Awaited<ReturnType<Payload['auth']>>>({
        user: mock<User & { collection: 'users' }>({ id: 'user', collection: 'users' }),
      }),
    )
    vi.mocked(getPayload).mockResolvedValue(payload)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.clearAllMocks()
  })

  it.each(['/posts/fixture', '/posts/fixture?tab=1#top', '/posts/./fixture'])(
    'opens a page of this site: %s',
    async (path) => {
      await preview(path)
      expect(redirect).toHaveBeenCalledWith(path.replace('/./', '/'))
    },
  )

  it.each(['/.//other.example/page', '/x/..//other.example', '//other.example', 'posts/fixture'])(
    'refuses a path that leaves this site',
    async (path) => {
      const response = await preview(path)
      expect(response.status).toBe(400)
      expect(redirect).not.toHaveBeenCalled()
    },
  )
})
