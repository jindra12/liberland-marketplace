import type { CollectionAfterChangeHook, CollectionAfterDeleteHook, Plugin } from 'payload'

import { invalidatePublicGraphQLCache } from '@/graphql/publicResponseCache'

/** Collections no public read returns. A write to any other collection clears the public GraphQL cache. */
const PRIVATE_COLLECTIONS = new Set([
  'accounts',
  'addresses',
  'admin-invitations',
  'carts',
  'checkout-sessions',
  'form-submissions',
  'jwks',
  'oauthAccessTokens',
  'oauthApplications',
  'oauthConsents',
  'orders',
  'sessions',
  'transactions',
  'verifications',
])

const invalidateAfterChange: CollectionAfterChangeHook = ({ doc }) => {
  invalidatePublicGraphQLCache()
  return doc
}

const invalidateAfterDelete: CollectionAfterDeleteHook = ({ doc }) => {
  invalidatePublicGraphQLCache()
  return doc
}

/** Registered last, so it also covers the collections other plugins add. */
export const publicGraphQLCachePlugin: Plugin = (config) => ({
  ...config,
  collections: config.collections?.map((collection) =>
    PRIVATE_COLLECTIONS.has(collection.slug)
      ? collection
      : {
          ...collection,
          hooks: {
            ...collection.hooks,
            afterChange: [...(collection.hooks?.afterChange ?? []), invalidateAfterChange],
            afterDelete: [...(collection.hooks?.afterDelete ?? []), invalidateAfterDelete],
          },
        },
  ),
})
