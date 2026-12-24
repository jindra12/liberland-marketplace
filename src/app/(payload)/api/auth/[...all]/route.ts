import { getPayloadAuthInstance } from '../auth-instance'
import { confirmSignOut, isSignOutForm, isTrustedSignOut } from '../utils'
import { getServerSideURL } from '@/utilities/getURL'

export const dynamic = 'force-dynamic'

const ALLOWED_ORIGINS = (process.env.OIDC_REDIRECT_URLS || '')
  .split(',')
  .filter(Boolean)
  .map((url) => new URL(url).origin)

const corsHeaders = (origin: string): HeadersInit => {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Credentials': 'true',
  }
}

const isAllowedOrigin = (req: Request): string | null => {
  const origin = req.headers.get('origin')
  return origin && ALLOWED_ORIGINS.includes(origin) ? origin : null
}

const getSignOutRedirect = (req: Request): string => {
  const fallback = ALLOWED_ORIGINS[0] ?? new URL(req.url).origin
  const callbackURL = new URL(req.url).searchParams.get('callbackURL')

  if (!callbackURL) {
    return fallback
  }

  try {
    const callback = new URL(callbackURL)
    return ALLOWED_ORIGINS.includes(callback.origin) ? callback.toString() : fallback
  } catch {
    return fallback
  }
}

const handleSignOutRedirect = async (
  req: Request,
  payloadAuth: Awaited<ReturnType<typeof getPayloadAuthInstance>>,
) => {
  const headers = new Headers(req.headers)
  headers.set('origin', new URL(getServerSideURL()).origin)
  headers.set('content-type', 'application/json')
  const signOutRequest = new Request(req.url, { method: 'POST', headers, body: '{}' })
  const signOutResponse = await payloadAuth.betterAuth.handler(signOutRequest)
  if (!signOutResponse.ok) {
    return signOutResponse
  }
  const redirectResponse = new Response(null, {
    status: 303,
    headers: { Location: getSignOutRedirect(req) },
  })

  signOutResponse.headers.getSetCookie().forEach((cookie) => {
    redirectResponse.headers.append('Set-Cookie', cookie)
  })

  return redirectResponse
}

const handler = async (req: Request) => {
  const path = new URL(req.url).pathname
  if (
    ['/api/auth/oauth2/authorize', '/api/auth/oauth2/token', '/api/auth/oauth2/revoke'].includes(
      path,
    )
  ) {
    const { maybeHandlePoppyOAuth } = await import('@/poppy/http/utils')
    const poppy = await maybeHandlePoppyOAuth(req)
    if (poppy) {
      return poppy
    }
  }
  const payloadAuth = await getPayloadAuthInstance()

  if (path.endsWith('/sign-out') && (req.method === 'GET' || isSignOutForm(req))) {
    return isTrustedSignOut(req.headers)
      ? handleSignOutRedirect(req, payloadAuth)
      : confirmSignOut()
  }

  const origin = isAllowedOrigin(req)

  if (req.method === 'OPTIONS' && origin) {
    return new Response(null, {
      status: 204,
      // Lets browsers reuse the preflight instead of repeating it per request (Chrome caps it at 2h).
      headers: { ...corsHeaders(origin), 'Access-Control-Max-Age': '86400' },
    })
  }

  const response = await payloadAuth.betterAuth.handler(req)

  if (origin) {
    const headers = new Headers(response.headers)
    for (const [key, value] of Object.entries(corsHeaders(origin))) {
      headers.set(key, value)
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }

  return response
}

export const GET = handler
export const POST = handler
export const OPTIONS = handler
