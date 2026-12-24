import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { revokePoppyAccountGrants } from '@/poppy/accounts/utils'
import {
  createAuthenticationFixture,
  loadConfiguredAuthOptions,
  registerAuthenticationUser,
  requestAuthentication,
  seedOAuthGrant,
} from './authentication/utils'

vi.mock('payload-auth/better-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('payload-auth/better-auth')>()
  return { ...actual, betterAuthPlugin: vi.fn(actual.betterAuthPlugin) }
})
vi.mock('@/utilities/sendAuthEmail', () => ({ sendAuthEmail: vi.fn() }))
vi.mock('@/poppy/accounts/utils', () => ({ revokePoppyAccountGrants: vi.fn() }))

vi.stubEnv('BETTER_AUTH_SECRET', 'unit-test-auth-secret-not-used-in-production')
vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://auth.example')
vi.stubEnv('OIDC_REDIRECT_URLS', '')
const options = await loadConfiguredAuthOptions()

const PASSWORD = 'unit-test-password-12345'

const createSignedInAccount = async () => {
  const auth = await createAuthenticationFixture(options)
  const account = await registerAuthenticationUser(auth)
  await seedOAuthGrant(auth, account.userId)
  const context = await auth.$context
  await context.adapter.create({
    model: 'oauthAccessToken',
    data: {
      userId: account.userId,
      clientId: 'confidential-client',
      accessToken: 'other-access-token',
      refreshToken: 'other-refresh-token',
      accessTokenExpiresAt: new Date(Date.now() + 3600000),
      refreshTokenExpiresAt: new Date(Date.now() + 86400000),
      scopes: 'openid',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  })
  const otherSession = await requestAuthentication(auth, '/sign-in/email', {
    email: 'account@example.test',
    password: PASSWORD,
  })
  return { auth, account, otherCookie: readCookies(otherSession) }
}

const readCookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')

const changePassword = async (args: {
  auth: Awaited<ReturnType<typeof createAuthenticationFixture>>
  cookie: string
  currentPassword: string
  accessToken?: string
}) =>
  args.auth.handler(
    new Request('https://auth.example/api/auth/change-password', {
      method: 'POST',
      headers: {
        origin: 'https://auth.example',
        'content-type': 'application/json',
        cookie: args.cookie,
        ...(args.accessToken ? { authorization: `Bearer ${args.accessToken}` } : {}),
      },
      body: JSON.stringify({
        currentPassword: args.currentPassword,
        newPassword: 'replacement-password-12345',
        revokeOtherSessions: false,
      }),
    }),
  )

const readSession = async (
  auth: Awaited<ReturnType<typeof createAuthenticationFixture>>,
  cookie: string,
) => (await requestAuthentication(auth, '/get-session', undefined, cookie)).json()

const listAccessTokens = async (auth: Awaited<ReturnType<typeof createAuthenticationFixture>>) => {
  const context = await auth.$context
  const grants = await context.adapter.findMany<{ accessToken: string }>({
    model: 'oauthAccessToken',
  })
  return grants.map((grant) => grant.accessToken)
}

describe('Changing the password while signed in', () => {
  afterAll(() => vi.unstubAllEnvs())
  beforeEach(() => vi.mocked(revokePoppyAccountGrants).mockClear())

  it('ends every other session and grant but keeps this browser signed in', async () => {
    const { auth, account, otherCookie } = await createSignedInAccount()
    const response = await changePassword({
      auth,
      cookie: account.cookie,
      currentPassword: PASSWORD,
    })
    expect(response.status).toBe(200)
    expect(await readSession(auth, otherCookie)).toBeNull()
    expect(await readSession(auth, readCookies(response))).toMatchObject({
      user: { id: account.userId },
    })
    expect(await listAccessTokens(auth)).toEqual([])
    expect(revokePoppyAccountGrants).toHaveBeenCalledWith(account.userId)
  })

  it('keeps the grant of the client that made the change', async () => {
    const { auth, account } = await createSignedInAccount()
    const response = await changePassword({
      auth,
      cookie: account.cookie,
      currentPassword: PASSWORD,
      accessToken: 'initial-access-token',
    })
    expect(response.status).toBe(200)
    expect(await listAccessTokens(auth)).toEqual(['initial-access-token'])
  })

  it('leaves sessions and grants alone when the current password is wrong', async () => {
    const { auth, account, otherCookie } = await createSignedInAccount()
    const response = await changePassword({
      auth,
      cookie: account.cookie,
      currentPassword: 'not-the-current-password',
    })
    expect(response.status).toBe(400)
    expect(await readSession(auth, otherCookie)).not.toBeNull()
    expect(await listAccessTokens(auth)).toHaveLength(2)
    expect(revokePoppyAccountGrants).not.toHaveBeenCalled()
  })
})
