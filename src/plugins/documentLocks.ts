import type { Plugin } from 'payload'

import { saveDespiteLocks } from '@/security/documentLocks/utils'

/** Registered last, so it also covers the collections other plugins add. */
export const documentLocksPlugin: Plugin = (config) => ({
  ...config,
  collections: config.collections?.map((collection) => ({
    ...collection,
    hooks: {
      ...collection.hooks,
      beforeOperation: [...(collection.hooks?.beforeOperation ?? []), saveDespiteLocks],
    },
  })),
})
