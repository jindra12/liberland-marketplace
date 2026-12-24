import { afterAll, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import { findOperation, type Payload, type PayloadRequest } from 'payload'
import type { User } from '@/payload-types'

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
const config = await (await import('@/payload.config')).default
afterAll(() => vi.unstubAllEnvs())

const queryDrafts = async (slug: string, filter: string, role?: 'admin' | 'user') => {
  const payload = mockDeep<Payload>()
  payload.db.queryDrafts.mockResolvedValue({
    docs: [],
    hasNextPage: false,
    hasPrevPage: false,
    limit: 10,
    pagingCounter: 1,
    totalDocs: 0,
    totalPages: 1,
  })
  Object.assign(payload, {
    collections: Object.fromEntries(
      config.collections.map((entry) => [entry.slug, { config: entry }]),
    ),
    config,
  })
  const req = mock<PayloadRequest>()
  Object.assign(req, {
    context: {},
    locale: undefined,
    payload,
    payloadAPI: 'REST',
    query: {},
    user: role
      ? mock<User & { collection: 'users' }>({ id: 'member', role: [role], collection: 'users' })
      : null,
  })
  await findOperation({
    collection: req.payload.collections[slug as 'jobs'],
    draft: true,
    overrideAccess: false,
    req,
    where: { [filter]: { equals: 'value' } },
  })
  return JSON.stringify(payload.db.queryDrafts.mock.calls[0]?.[0].where)
}

describe('Filters on drafts', () => {
  it.each(['jobs', 'posts', 'products', 'startups'])(
    'match %s only through companies the visitor may read',
    async (slug) => {
      const published = JSON.stringify({ 'version.company._status': { equals: 'published' } })
      expect(await queryDrafts(slug, 'company.name')).toContain(published)
      expect(await queryDrafts(slug, 'company__name')).toContain(published)
      expect(await queryDrafts(slug, 'company.name', 'user')).toContain(
        JSON.stringify({ 'version.company.createdBy': { equals: 'member' } }),
      )
    },
  )

  it('match through any company for administrators', async () => {
    expect(await queryDrafts('jobs', 'company.name', 'admin')).not.toContain('company._status')
  })
})
