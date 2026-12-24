import { z } from 'zod'
import { getPayloadAuthInstance } from '@/app/(payload)/api/auth/auth-instance'
import { LOOPBACK_HOSTNAMES, PERMISSION_DESCRIPTIONS } from './constants'
import type { ConsentRequest } from './types'

const authorizationSchema = z.object({
  clientId: z.string(),
  redirectURI: z.url(),
  requireConsent: z.literal(true),
  scope: z.array(z.string()),
})

/** What the authorization endpoint stored for this request; the page's own query string is not trusted. */
const parseAuthorization = (value: string) => {
  try {
    return authorizationSchema.safeParse(JSON.parse(value)).data
  } catch {
    return undefined
  }
}

/** Names who receives the authorization code: a website's host or an app on the user's own device. */
export const describeDestination = (redirectURI: string): string => {
  const url = new URL(redirectURI)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return `An app on your device that opens ${url.protocol} links`
  }
  return LOOPBACK_HOSTNAMES.includes(url.hostname)
    ? `A program running on your device (${url.host})`
    : url.host
}

export const findConsentRequest = async (consentCode: string): Promise<ConsentRequest | null> => {
  const payload = await getPayloadAuthInstance()
  const context = await payload.betterAuth.$context
  const verification = await context.internalAdapter.findVerificationValue(consentCode)
  if (!verification || new Date(verification.expiresAt) < new Date()) {
    return null
  }
  const authorization = parseAuthorization(verification.value)
  if (!authorization) {
    return null
  }
  const { docs } = await payload.find({
    collection: 'oauthApplications',
    where: { clientId: { equals: authorization.clientId } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  return {
    applicationName: docs[0]?.name || 'Unnamed application',
    destination: describeDestination(authorization.redirectURI),
    permissions: authorization.scope.map((scope) => PERMISSION_DESCRIPTIONS[scope] ?? scope),
  }
}
