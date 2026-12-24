import type { CollectionConfig, Config, Field } from 'payload'

import { adminOnlyFieldAccess } from '@/access/admin'
import { adminOrSelfFieldAccess } from '@/access/adminOrSelf'

const PROTECTED_FIELDS = ['email', 'emailVerified', 'role']
const PRIVATE_FIELDS = [...PROTECTED_FIELDS, 'identity', 'phone', 'shippingAddress', 'wallets']

export const protectUserFields = (config: Config): Config => ({
  ...config,
  collections: (config.collections ?? []).map((collection: CollectionConfig) => {
    if (collection.slug !== 'users') return collection

    return {
      ...collection,
      fields: (collection.fields ?? []).map((field): Field => {
        if (!('name' in field) || !PRIVATE_FIELDS.includes(field.name)) return field
        if (field.type === 'ui' || field.type === 'join') return field

        return {
          ...field,
          access: {
            ...(field.access as Record<string, unknown>),
            read: adminOrSelfFieldAccess,
            ...(PROTECTED_FIELDS.includes(field.name) ? { update: adminOnlyFieldAccess } : {}),
          },
        } as Field
      }),
    }
  }),
})
