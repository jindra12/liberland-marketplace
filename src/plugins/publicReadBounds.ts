import type { Plugin } from 'payload'

import { boundPublicReads } from '@/security/publicReads/utils'

/** Registered last, so it also covers the collections other plugins add. Runs before their own hooks. */
export const publicReadBoundsPlugin: Plugin = (config) => ({
  ...config,
  collections: config.collections?.map((collection) => ({
    ...collection,
    hooks: {
      ...collection.hooks,
      beforeOperation: [boundPublicReads, ...(collection.hooks?.beforeOperation ?? [])],
    },
  })),
})
