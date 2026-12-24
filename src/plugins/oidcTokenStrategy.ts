import {
  AuthenticationError,
  type AuthStrategy,
  type CollectionConfig,
  type Config,
  type CollectionMeHook,
} from 'payload'
import { findActiveMarketplaceGrant } from './utils'

/** Opaque tokens have a stored expiry; Payload must not try to decode them as JWTs. */
const oidcAccessTokenMe: CollectionMeHook = async ({ args, user }) => {
  if (user?._strategy !== 'oidc-access-token') return

  const grant = await findActiveMarketplaceGrant(args.req.payload, args.currentToken!, args.req)
  if (!grant) throw new AuthenticationError()

  return { user, exp: Math.floor(grant.expiresAt / 1000) }
}

/**
 * Payload auth strategy that validates OIDC access tokens from the Authorization header.
 *
 * The better-auth oidcProvider issues opaque access tokens stored in the
 * oauthAccessTokens collection. This strategy lets frontends authenticate
 * Payload API requests with `Authorization: Bearer <oidc-access-token>`.
 */
const oidcAccessTokenStrategy: AuthStrategy = {
  name: 'oidc-access-token',
  authenticate: async ({ headers, payload, req }) => {
    const auth = headers.get('authorization')
    if (!auth?.startsWith('Bearer ')) return { user: null }

    const token = auth.slice(7)
    if (!token) return { user: null }

    try {
      const grant = await findActiveMarketplaceGrant(payload, token, req)
      if (!grant) return { user: null }

      const userId =
        typeof grant.record.user === 'string' ? grant.record.user : grant.record.user?.id
      if (!userId) return { user: null }

      // The result becomes req.user, so it carries the account's own fields but no related documents.
      const user = await payload.findByID({
        collection: 'users',
        id: userId,
        depth: 0,
        joins: false,
        req,
      })
      if (!user || user.banned) {
        return { user: null }
      }

      return {
        user: {
          ...user,
          collection: 'users',
          _strategy: 'oidc-access-token',
        },
      }
    } catch {
      return { user: null }
    }
  },
}

/**
 * Appends the OIDC access-token auth strategy to the Users collection.
 * Must run after betterAuthPlugin so the existing strategies array exists.
 */
export const addOIDCTokenStrategy = (config: Config): Config => ({
  ...config,
  collections: (config.collections ?? []).map((collection: CollectionConfig) => {
    if (collection.slug !== 'users') return collection

    const existingAuth = typeof collection.auth === 'object' ? collection.auth : {}
    const existingStrategies = existingAuth.strategies ?? []

    return {
      ...collection,
      hooks: {
        ...collection.hooks,
        me: [...(collection.hooks?.me ?? []), oidcAccessTokenMe],
      },
      auth: {
        ...existingAuth,
        strategies: [...existingStrategies, oidcAccessTokenStrategy],
      },
    }
  }),
})
