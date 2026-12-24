import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const { handler } = vi.hoisted(() => ({ handler: vi.fn<(request: Request) => Promise<Response>>() }))
vi.mock('@/app/(payload)/api/auth/auth-instance', () => ({
  getPayloadAuthInstance: async () => ({ betterAuth: { handler } }),
}))

vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://backend.example')
vi.stubEnv('NEXT_PUBLIC_FRONTEND_URL', 'https://frontend.example')
vi.stubEnv('OIDC_REDIRECT_URLS', 'https://frontend.example/callback,https://partner.example/callback')
const { GET, POST } = await import('@/app/(payload)/api/auth/[...all]/route')
afterAll(() => vi.unstubAllEnvs())

const url =
  'https://backend.example/api/auth/sign-out?callbackURL=https%3A%2F%2Fpartner.example%2Fhome'

describe('Signing out by link', () => {
  beforeEach(() => {
    handler.mockReset().mockImplementation(
      async () => new Response('{}', { headers: { 'Set-Cookie': 'session=; Max-Age=0' } }),
    )
  })

  it.each([
    {
      from: "the frontend on the backend's site",
      headers: new Headers({
        'sec-fetch-dest': 'document',
        'sec-fetch-site': 'same-site',
      }),
    },
    {
      from: 'a frontend on another site',
      headers: new Headers({
        'sec-fetch-dest': 'document',
        'sec-fetch-site': 'cross-site',
        referer: 'https://partner.example/',
      }),
    },
    {
      from: 'a typed address',
      headers: new Headers({
        'sec-fetch-dest': 'document',
        'sec-fetch-site': 'none',
      }),
    },
    {
      from: 'an older browser',
      headers: new Headers({
        referer: 'https://frontend.example/profile',
      }),
    },
  ])('signs out at once and returns to the frontend from $from', async ({ headers }) => {
    const response = await GET(new Request(url, { headers }))
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('https://partner.example/home')
    expect(response.headers.getSetCookie()).toEqual(['session=; Max-Age=0'])
  })

  it.each([
    {
      from: 'another site',
      headers: new Headers({
        'sec-fetch-dest': 'document',
        'sec-fetch-site': 'cross-site',
        referer: 'https://other.example/',
      }),
    },
    { from: 'an unnamed page', headers: new Headers() },
    {
      from: 'an embedded image',
      headers: new Headers({
        'sec-fetch-dest': 'image',
        'sec-fetch-site': 'same-site',
      }),
    },
  ])('asks first when the link comes from $from', async ({ headers }) => {
    const response = await GET(new Request(url, { headers }))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(response.headers.getSetCookie()).toEqual([])
    expect(await response.text()).toContain('<form method="post">')
    expect(handler).not.toHaveBeenCalled()
  })

  it('signs out through the confirmation form, but not through a form on another site', async () => {
    const submit = (origin: string) =>
      POST(
        new Request(url, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
          body: '',
        }),
      )
    expect((await submit('https://other.example')).status).toBe(200)
    expect(handler).not.toHaveBeenCalled()
    const response = await submit('https://backend.example')
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('https://partner.example/home')
  })

  it("leaves the API's own sign-out request alone", async () => {
    const request = new Request('https://backend.example/api/auth/sign-out', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://backend.example' },
      body: '{}',
    })
    expect((await POST(request)).status).toBe(200)
    expect(handler).toHaveBeenCalledWith(request)
  })
})
