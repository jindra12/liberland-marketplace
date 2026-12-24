import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import type { PayloadRequest } from 'payload'
import { Users } from '@/collections/Users'

/** Runs the collection's own create hook; `accounts` is how many stored users match its lookup. */
const signUp = async (args: { email: string; accounts?: number }) => {
  const hook = Users.hooks?.beforeChange?.[0]
  if (!hook) {
    throw new Error('Missing configured user creation hook')
  }
  const req = mockDeep<PayloadRequest>({ context: {} })
  req.user = null
  req.payload.find.mockResolvedValue({
    docs: [],
    hasNextPage: false,
    hasPrevPage: false,
    limit: 1,
    pagingCounter: 1,
    totalDocs: args.accounts ?? 0,
    totalPages: 1,
  })
  return hook({
    collection: { ...Users, slug: 'users' } as Parameters<typeof hook>[0]['collection'],
    context: {},
    data: { email: args.email, role: ['admin'] },
    operation: 'create',
    req,
  })
}

const ADMINISTRATOR = { role: ['admin'], initialAdministrator: 'initial-administrator' }
const REGULAR_USER = { role: ['user'], initialAdministrator: undefined }

describe('First administrator of an installation', () => {
  afterEach(() => vi.unstubAllEnvs())

  it.each([
    { email: 'Operator@example.test', expected: ADMINISTRATOR },
    { email: 'visitor@example.test', expected: REGULAR_USER },
  ])('follows the configured address for $email', async (fixture) => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('INITIAL_ADMIN_EMAIL', ' operator@Example.test ')
    expect(await signUp({ email: fixture.email })).toMatchObject(fixture.expected)
  })

  it('adds no administrator by sign-up once there is one', async () => {
    vi.stubEnv('INITIAL_ADMIN_EMAIL', 'operator@example.test')
    expect(await signUp({ email: 'operator@example.test', accounts: 1 })).toMatchObject(
      REGULAR_USER,
    )
  })

  it.each([
    { environment: 'production', expected: REGULAR_USER },
    { environment: 'development', expected: ADMINISTRATOR },
  ])('without a configured address in $environment', async (fixture) => {
    vi.stubEnv('NODE_ENV', fixture.environment)
    vi.stubEnv('INITIAL_ADMIN_EMAIL', '')
    expect(await signUp({ email: 'first@example.test' })).toMatchObject(fixture.expected)
  })
})
