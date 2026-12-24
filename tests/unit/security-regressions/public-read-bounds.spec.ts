import { afterAll, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { PayloadRequest } from 'payload'
import type { User } from '@/payload-types'
import {
  PUBLIC_READ_MAX_DEPTH,
  PUBLIC_READ_MAX_LIMIT,
  REST_REQUESTS_PER_MINUTE,
} from '@/security/publicReads/constants'
import type { ReadArguments } from '@/security/publicReads/types'
import { boundPublicReads, limitRestRequest } from '@/security/publicReads/utils'

vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'unit-test-email',
    defaultFromAddress: 'unit@example.test',
    defaultFromName: 'Unit tests',
    sendEmail: vi.fn(),
  }),
}))

vi.stubEnv('BETTER_AUTH_SECRET', 'unit-test-secret-not-a-production-credential')
vi.stubEnv('PAYLOAD_SECRET', 'unit-test-payload-secret')
vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://backend.example')
vi.stubEnv('NEXT_PUBLIC_FRONTEND_URL', 'https://frontend.example')
// Loads the configuration only; nothing connects to MongoDB.
const config = await (await import('@/payload.config')).default
afterAll(() => vi.unstubAllEnvs())

const read = (args: ReadArguments, caller: { overrideAccess?: boolean; role?: 'admin' | 'user' } = {}) => {
  const req = mockDeep<PayloadRequest>()
  req.user = caller.role
    ? mock<User & { collection: 'users' }>({ id: 'fixture', role: [caller.role], collection: 'users' })
    : null
  return boundPublicReads(
    Object.assign(mockDeep<Parameters<typeof boundPublicReads>[0]>(), {
      args,
      operation: 'read' as const,
      overrideAccess: caller.overrideAccess,
      req,
    }),
  )
}

const page = { limit: PUBLIC_READ_MAX_LIMIT, pagination: true }

describe('Public read bounds', () => {
  it('covers every configured collection', () => {
    const uncovered = config.collections
      .filter((collection) => !collection.hooks.beforeOperation?.includes(boundPublicReads))
      .map((collection) => collection.slug)
    // Payload adds its own collections after the plugins. None of them is readable by visitors.
    expect(uncovered.filter((slug) => !slug.startsWith('payload-'))).toEqual([])
  })

  it.each([
    { asked: {}, answered: {} },
    { asked: { limit: 100, depth: 2 }, answered: { limit: 100, depth: 2 } },
    { asked: { limit: 50, pagination: false }, answered: { limit: 50, pagination: false } },
    { asked: { limit: 0 }, answered: page },
    { asked: { pagination: false }, answered: page },
    { asked: { limit: -1 }, answered: page },
    { asked: { limit: PUBLIC_READ_MAX_LIMIT + 1 }, answered: page },
    { asked: { depth: 10 }, answered: { depth: PUBLIC_READ_MAX_DEPTH } },
  ])('gives a visitor at most one page: $asked', async ({ asked, answered }) => {
    expect(await read(asked)).toEqual(answered)
    expect(await read(asked, { role: 'user' })).toEqual(answered)
  })

  it("leaves administrators and the backend's own reads alone", async () => {
    const everything = { depth: 10, limit: 0, pagination: false }
    expect(await read(everything, { role: 'admin' })).toEqual(everything)
    expect(await read(everything, { overrideAccess: true })).toEqual(everything)
    expect(await read(everything, { overrideAccess: false })).toEqual(everything)
  })

  it('counts REST requests per client but not media files', async () => {
    const request = (path: string, client: string) =>
      new Request(`https://backend.example${path}`, { headers: { 'x-real-ip': client } })
    vi.stubEnv('VERCEL', '0')
    const answers = await Promise.all(
      Array.from({ length: REST_REQUESTS_PER_MINUTE }, () =>
        limitRestRequest(request('/api/posts?limit=10', '192.0.2.1')),
      ),
    )
    expect(answers.every((answer) => answer === null)).toBe(true)
    expect((await limitRestRequest(request('/api/posts', '192.0.2.1')))?.status).toBe(429)
    expect(await limitRestRequest(request('/api/media/file/photo.png', '192.0.2.1'))).toBeNull()
    expect(await limitRestRequest(request('/api/posts', '192.0.2.2'))).toBeNull()
  })
})
