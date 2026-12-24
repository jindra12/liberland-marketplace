import { afterAll, describe, expect, it, vi } from 'vitest'
import { isClientRedirectAddress } from '@/security/oauth/utils'
import {
  createAuthenticationFixture,
  loadConfiguredAuthOptions,
  registerAuthenticationUser,
  requestAuthentication,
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

const SUPPORTED_ADDRESSES = [
  'https://client.example/callback?tenant=1',
  'http://localhost:33418/callback',
  'http://127.0.0.1:7777/',
  'http://[::1]:7777/callback',
  'cursor://anysphere.cursor-retrieval/oauth/callback',
  'vscode://publisher.extension/callback',
  'com.example.app:/oauth2redirect',
  'urn:ietf:wg:oauth:2.0:oob',
]
const UNUSABLE_ADDRESSES = [
  'data:text/plain,done',
  'https://client.example/callback?choice=1,2',
  'blob:https://client.example/1',
  'view-source:https://client.example/',
  '/callback',
  '',
]

const register = async (
  auth: Awaited<ReturnType<typeof createAuthenticationFixture>>,
  redirectURIs: string[],
) =>
  auth.handler(
    new Request('https://auth.example/api/auth/oauth2/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Fixture agent',
        redirect_uris: redirectURIs,
        token_endpoint_auth_method: 'none',
      }),
    }),
  )

describe('OAuth client redirect addresses', () => {
  afterAll(() => vi.unstubAllEnvs())

  it.each(SUPPORTED_ADDRESSES)('lets a client register and use %s', async (address) => {
    const auth = await createAuthenticationFixture(options)
    const account = await registerAuthenticationUser(auth)
    const response = await register(auth, [address])
    expect(response.ok).toBe(true)
    const client: { client_id: string } = await response.json()
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: address,
      code_challenge_method: 'S256',
      code_challenge: 'fixture-challenge',
    })
    const authorization = await requestAuthentication(
      auth,
      `/oauth2/authorize?${query}`,
      undefined,
      account.cookie,
    )
    expect(authorization.headers.get('location')).toMatch(/^\/oauth-consent\?/)
  })

  it.each(UNUSABLE_ADDRESSES)('refuses to register "%s" with a readable error', async (address) => {
    const auth = await createAuthenticationFixture(options)
    const response = await register(auth, ['https://client.example/callback', address])
    expect(response.status).toBe(400)
    const context = await auth.$context
    expect(await context.adapter.findMany({ model: 'oauthApplication' })).toEqual([])
  })

  it('names the problem in the OAuth error format', async () => {
    const auth = await createAuthenticationFixture(options)
    const response = await register(auth, ['https://client.example/callback?choice=1,2'])
    expect(await response.json()).toMatchObject({
      error: 'invalid_redirect_uri',
      error_description: expect.stringContaining('%2C'),
    })
  })

  it('does not start an authorization for an unusable address that is already stored', async () => {
    const auth = await createAuthenticationFixture(options)
    const account = await registerAuthenticationUser(auth)
    const context = await auth.$context
    await context.adapter.create({
      model: 'oauthApplication',
      data: {
        name: 'Earlier client',
        clientId: 'earlier-client',
        clientSecret: 'fixture-secret',
        type: 'web',
        disabled: false,
        redirectUrls: 'about:blank',
      },
    })
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: 'earlier-client',
      redirect_uri: 'about:blank',
      code_challenge_method: 'S256',
      code_challenge: 'fixture-challenge',
    })
    const response = await requestAuthentication(
      auth,
      `/oauth2/authorize?${query}`,
      undefined,
      account.cookie,
    )
    expect(response.status).toBe(400)
  })

  it.each(['JavaScript:done', 'VBScript:done', 'DATA:,done'])(
    'ignores the case of a scheme for %s',
    (address) => {
      expect(isClientRedirectAddress(address)).toBe(false)
    },
  )
})
