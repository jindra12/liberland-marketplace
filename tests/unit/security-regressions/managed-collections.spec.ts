import { afterAll, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { PayloadRequest } from 'payload'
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
// Load configuration during module setup, not inside a timed test hook.
// This does not initialize Payload or connect to MongoDB.
const config = await (await import('@/payload.config')).default
afterAll(() => vi.unstubAllEnvs())

type Operation = 'create' | 'read' | 'update' | 'delete'

const createRequest = (role?: 'admin' | 'user') => {
  const req = mockDeep<PayloadRequest>()
  req.user = role
    ? mock<User & { collection: 'users' }>({ id: role, role: [role], collection: 'users' })
    : null
  return req
}

const getCollection = (slug: string) => {
  const collection = config.collections.find((entry) => entry.slug === slug)
  if (!collection) {
    throw new Error(`Missing configured ${slug} collection`)
  }
  return collection
}

const checkAccess = async (slug: string, operation: Operation, role?: 'admin' | 'user') => {
  const access = getCollection(slug).access[operation]
  return access({ req: createRequest(role) })
}

describe('Collections managed by administrators', () => {
  it.each([
    { slug: 'forms', operation: 'create' as const },
    { slug: 'forms', operation: 'update' as const },
    { slug: 'forms', operation: 'delete' as const },
    { slug: 'form-submissions', operation: 'read' as const },
    { slug: 'form-submissions', operation: 'delete' as const },
  ])('lets only administrators $operation $slug', async ({ slug, operation }) => {
    expect(await checkAccess(slug, operation, 'admin')).toBe(true)
    expect(await checkAccess(slug, operation, 'user')).toBe(false)
    expect(await checkAccess(slug, operation)).toBe(false)
  })

  it.each([
    { slug: 'forms', operation: 'read' as const },
    { slug: 'form-submissions', operation: 'create' as const },
  ])('keeps $operation on $slug public', async ({ slug, operation }) => {
    expect(await checkAccess(slug, operation)).toBe(true)
  })

  it('shows the mail recipients of a form to administrators only', async () => {
    const emails = getCollection('forms').flattenedFields.find((field) => field.name === 'emails')
    const read = emails && 'access' in emails ? emails.access?.read : undefined
    if (!read) {
      throw new Error('Missing configured read access on form recipients')
    }
    expect(await read({ req: createRequest('admin') })).toBe(true)
    expect(await read({ req: createRequest() })).toBe(false)
  })
})
