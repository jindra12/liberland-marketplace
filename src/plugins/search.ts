import { searchPlugin } from '@payloadcms/plugin-search'
import { adminOnly } from '@/access/admin'
import { searchFields } from '@/search/fieldOverrides'
import { beforeSyncWithSearch } from '@/search/beforeSync'
import { indexedCollections } from '@/search/constants'
import { applySearchRanking, normalizeSearchQuery } from '@/search/utils'

export const marketplaceSearchPlugin = searchPlugin({
  collections: [...indexedCollections],
  beforeSync: beforeSyncWithSearch,
  searchOverrides: {
    // The plugin only locks `create`; without these, any signed-in user could edit or delete
    // index entries. Syncing runs through the Local API and is unaffected.
    access: {
      update: adminOnly,
      delete: adminOnly,
    },
    fields: ({ defaultFields }) => [...defaultFields, ...searchFields],
    admin: { group: 'Directory' },
    hooks: { beforeOperation: [normalizeSearchQuery], afterOperation: [applySearchRanking] },
  },
})
