import { load } from 'cheerio'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'
import OAuthConsentPage from '@/app/(frontend)/oauth-consent/page'
import { getPayloadAuthInstance } from '@/app/(payload)/api/auth/auth-instance'

vi.mock('@/app/(payload)/api/auth/auth-instance', () => ({ getPayloadAuthInstance: vi.fn() }))

const storeAuthorization = (args: {
  redirectURI?: string
  expiresAt?: Date
  requireConsent?: boolean
  value?: string
}) => {
  const verification = {
    expiresAt: args.expiresAt ?? new Date(Date.now() + 60000),
    value:
      args.value ??
      JSON.stringify({
        clientId: 'fixture-client',
        redirectURI: args.redirectURI ?? 'https://agent.example/callback',
        requireConsent: args.requireConsent ?? true,
        scope: ['openid', 'marketplace:access', 'custom:scope'],
        userId: 'fixture-user',
      }),
  }
  const instance = {
    betterAuth: {
      $context: Promise.resolve({
        internalAdapter: {
          findVerificationValue: async (code: string) =>
            code === 'fixture-code' ? verification : null,
        },
      }),
    },
    find: async () => ({ docs: [{ clientId: 'fixture-client', name: 'Fixture <b>agent</b>' }] }),
  }
  vi.mocked(getPayloadAuthInstance).mockResolvedValue(
    Object.assign(mock<Awaited<ReturnType<typeof getPayloadAuthInstance>>>(), instance),
  )
}

const renderPage = async (query: Record<string, string | undefined>) =>
  load(renderToStaticMarkup(await OAuthConsentPage({ searchParams: Promise.resolve(query) })))

describe('OAuth consent page', () => {
  beforeEach(() => storeAuthorization({}))

  it('describes the stored request rather than the page address', async () => {
    const page = await renderPage({
      consent_code: 'fixture-code',
      client_id: 'Something else',
      scope: 'openid',
    })
    const text = page('body').text()
    expect(text).toContain('Fixture <b>agent</b>')
    expect(text).toContain('Nswap has not verified it')
    expect(text).toContain('agent.example')
    expect(text).toContain('Full access to your account')
    expect(text).toContain('custom:scope')
    expect(text).not.toContain('Something else')
    expect(page('button').length).toBe(2)
  })

  it.each([
    { redirectURI: 'http://127.0.0.1:33418/callback', shown: 'your device (127.0.0.1:33418)' },
    { redirectURI: 'cursor://anysphere.cursor/callback', shown: 'your device that opens cursor:' },
    { redirectURI: 'https://user@agent.example/', shown: 'Access goes toagent.example' },
  ])('names the receiver of $redirectURI', async (fixture) => {
    storeAuthorization({ redirectURI: fixture.redirectURI })
    const page = await renderPage({ consent_code: 'fixture-code' })
    expect(page('body').text()).toContain(fixture.shown)
  })

  it.each([
    { label: 'unknown', query: { consent_code: 'other-code' }, stored: {} },
    { label: 'missing', query: {}, stored: {} },
    {
      label: 'expired',
      query: { consent_code: 'fixture-code' },
      stored: { expiresAt: new Date(0) },
    },
    {
      label: 'answered',
      query: { consent_code: 'fixture-code' },
      stored: { requireConsent: false },
    },
    {
      label: 'unrelated',
      query: { consent_code: 'fixture-code' },
      stored: { value: 'fixture-user' },
    },
  ])('offers no decision for an $label request', async (fixture) => {
    storeAuthorization(fixture.stored)
    const page = await renderPage({ ...fixture.query })
    expect(page('body').text()).toContain('no longer valid')
    expect(page('button').length).toBe(0)
  })
})
