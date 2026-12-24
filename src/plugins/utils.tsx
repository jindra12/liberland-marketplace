import type { CollectionConfig, Payload, PayloadRequest } from 'payload'
import { adminOnly, isAdminUser } from '@/access/admin'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { z } from 'zod'
import { getCurrentAuthContext } from '@better-auth/core/context'
import { MARKETPLACE_ACCESS_SCOPE } from '@/security/constants'

/** Resolve a live marketplace grant for both authentication and Payload's me hook. */
export const findActiveMarketplaceGrant = async (
  payload: Payload,
  accessToken: string,
  req?: PayloadRequest,
) => {
  const { docs } = await payload.find({
    collection: 'oauthAccessTokens',
    where: { accessToken: { equals: accessToken } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
    req,
  })
  const record = docs[0]
  if (!record?.scopes?.split(' ').includes(MARKETPLACE_ACCESS_SCOPE)) return

  const expiresAt = Date.parse(record.accessTokenExpiresAt || '')
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return

  return { record, expiresAt }
}

/** Browser clients authenticate with PKCE, never a bundled client secret. */
export const getFrontendOIDCClients = () => {
  const clientId = process.env.OIDC_CLIENT_ID
  if (!clientId) return []

  return [
    {
      clientId,
      clientSecret: '',
      name: 'Frontend App',
      type: 'public' as const,
      redirectUrls: (process.env.OIDC_REDIRECT_URLS || '').split(',').filter(Boolean),
      metadata: null,
    },
  ]
}

/** Auth services use Payload's Local API; their stored credentials are not user-facing CRUD. */
export const restrictAuthenticationCollection = (options: {
  collection: CollectionConfig
}): CollectionConfig => ({
  ...options.collection,
  access: {
    ...options.collection.access,
    admin: ({ req }) => isAdminUser(req.user),
    create: adminOnly,
    read: adminOnly,
    update: adminOnly,
    delete: adminOnly,
  },
})

/**
 * The JWT plugin is only here to sign OIDC id_tokens with JWKS. Its `/token` endpoint would mint a
 * server-signed JWT for any browser session, which no client needs and nothing should start trusting.
 */
export const rejectSessionJwtEndpoint = createAuthMiddleware(async (ctx) => {
  if (ctx.path === '/token') {
    throw new APIError('NOT_FOUND')
  }
})

/** A password change always ends the account's other sessions, whatever the caller asked for. */
export const beforeAuthRequest = createAuthMiddleware(async (ctx) => {
  await rejectSessionJwtEndpoint(ctx)
  if (ctx.path === '/change-password') {
    return { context: { body: { ...ctx.body, revokeOtherSessions: true } } }
  }
})

/** The legacy provider issues a new grant on refresh; retire the consumed grant only on success. */
export const retireExchangedRefreshToken = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== '/oauth2/token' || ctx.body?.grant_type !== 'refresh_token') {
    return
  }
  const issued = z
    .object({ access_token: z.string(), refresh_token: z.string() })
    .safeParse(ctx.context.returned)
  if (!issued.success || issued.data.refresh_token === ctx.body.refresh_token) {
    return
  }
  await ctx.context.adapter.deleteMany({
    model: 'oauthAccessToken',
    where: [{ field: 'refreshToken', value: ctx.body.refresh_token }],
  })
})

const revokeOAuthGrantsForUser = async (userId: string, keptAccessToken?: string) => {
  const ctx = await getCurrentAuthContext()
  await ctx.context.adapter.deleteMany({
    model: 'oauthAccessToken',
    where: [
      { field: 'userId', value: userId },
      ...(keptAccessToken
        ? [{ field: 'accessToken', operator: 'ne' as const, value: keptAccessToken }]
        : []),
    ],
  })
}

/** Ends every OAuth and Poppy grant of the account, except the one the current request came with. */
export const revokeGrantsForUser = async (
  userId: string,
  keptAccessToken?: string,
): Promise<void> => {
  await revokeOAuthGrantsForUser(userId, keptAccessToken)
  const { revokePoppyAccountGrants } = await import('@/poppy/accounts/utils')
  await revokePoppyAccountGrants(userId)
}

/** A changed password ends grants like a reset does; a client that sends its token stays signed in. */
const revokeGrantsAfterPasswordChange = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== '/change-password') {
    return
  }
  const changed = z.object({ user: z.object({ id: z.string() }) }).safeParse(ctx.context.returned)
  if (!changed.success) {
    return
  }
  const authorization = ctx.headers?.get('authorization')
  await revokeGrantsForUser(
    changed.data.user.id,
    authorization?.startsWith('Bearer ') ? authorization.slice(7) : undefined,
  )
})

export const afterAuthRequest = createAuthMiddleware(async (ctx) => {
  await retireExchangedRefreshToken(ctx)
  await revokeGrantsAfterPasswordChange(ctx)
})
