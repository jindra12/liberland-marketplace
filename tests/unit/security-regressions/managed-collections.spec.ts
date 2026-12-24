import { afterAll, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { PayloadRequest, TextFieldSingleValidation } from 'payload'
import type { User } from '@/payload-types'
import { URL_INPUT_MAX_LENGTH } from '@/fields/constants'
import { validateRedirectURL } from '@/fields/redirectFields'
import { limitFormSubmissions } from '@/forms/hooks'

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
    { slug: 'redirects', operation: 'create' as const },
    { slug: 'redirects', operation: 'update' as const },
    { slug: 'redirects', operation: 'delete' as const },
    { slug: 'pages', operation: 'create' as const },
    { slug: 'pages', operation: 'update' as const },
    { slug: 'pages', operation: 'delete' as const },
    { slug: 'payload-folders', operation: 'create' as const },
    { slug: 'payload-folders', operation: 'read' as const },
    { slug: 'payload-folders', operation: 'update' as const },
    { slug: 'payload-folders', operation: 'delete' as const },
  ])('lets only administrators $operation $slug', async ({ slug, operation }) => {
    expect(await checkAccess(slug, operation, 'admin')).toBe(true)
    expect(await checkAccess(slug, operation, 'user')).toBe(false)
    expect(await checkAccess(slug, operation)).toBe(false)
  })

  it.each([
    { slug: 'forms', operation: 'read' as const },
    { slug: 'form-submissions', operation: 'create' as const },
    { slug: 'redirects', operation: 'read' as const },
  ])('keeps $operation on $slug public', async ({ slug, operation }) => {
    expect(await checkAccess(slug, operation)).toBe(true)
  })

  it('counts form submissions', () => {
    expect(getCollection('form-submissions').hooks.beforeOperation).toContain(limitFormSubmissions)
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

  it('gives every collection and global its own access rules', () => {
    // Payload applies one shared rule, "any signed-in user", to whatever sets none of its own.
    const isUnset = getCollection('payload-preferences').access.create
    // People's own panel settings, and the edit locks that everyone in the panel sees.
    const shared = ['payload-preferences', 'payload-locked-documents']
    const operations: Operation[] = ['create', 'read', 'update', 'delete']
    const collections = config.collections
      .filter(({ slug }) => !shared.includes(slug))
      .flatMap(({ access, slug }) =>
        operations.filter((name) => access[name] === isUnset).map((name) => `${slug}.${name}`),
      )
    const globals = config.globals.flatMap(({ access, slug }) =>
      (['read', 'update'] as const)
        .filter((name) => access[name] === isUnset)
        .map((name) => `${slug}.${name}`),
    )
    expect([...collections, ...globals]).toEqual([])
  })

  it('keeps job statistics out of reach of the API', async () => {
    const access = config.globals.find(({ slug }) => slug === 'payload-jobs-stats')?.access
    expect(await access?.read({ req: createRequest('user') })).toBe(false)
    expect(await access?.read({ req: createRequest('admin') })).toBe(true)
    expect(await access?.update({ req: createRequest('admin') })).toBe(false)
  })

  it.each([
    { url: '/posts/welcome', accepted: true },
    { url: 'https://frontend.example/companies', accepted: true },
    { url: '//other.example', accepted: false },
    { url: 'mailto:someone@example.test', accepted: false },
    { url: 'posts/welcome', accepted: false },
  ])('accepts $url as a redirect address: $accepted', async ({ url, accepted }) => {
    const target = getCollection('redirects').flattenedFields.find((field) => field.name === 'to')
    const field = target && 'flattenedFields' in target ? target.flattenedFields : []
    expect(field.find((entry) => entry.name === 'url')).toMatchObject({
      maxLength: URL_INPUT_MAX_LENGTH,
      validate: validateRedirectURL,
    })
    const options = mockDeep<Parameters<TextFieldSingleValidation>[1]>({ maxLength: undefined })
    expect((await validateRedirectURL(url, options)) === true).toBe(accepted)
  })
})
