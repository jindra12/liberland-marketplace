import type { Access, SanitizedConfig } from 'payload'

import { adminOnly } from './admin'

const nobody: Access = () => false

const withInternalAccess = <T extends { access: object; slug: string }>(entity: T): T => {
  switch (entity.slug) {
    // The scheduler writes its run times through the database adapter, which these rules do not cover.
    case 'payload-jobs-stats':
      return { ...entity, access: { ...entity.access, read: adminOnly, update: nobody } }
    case 'payload-migrations':
      return {
        ...entity,
        access: { ...entity.access, create: nobody, delete: nobody, read: adminOnly, update: nobody },
      }
    default:
      return entity
  }
}

/** Sets access rules on what Payload registers itself, after all plugins have run. */
export const limitPayloadInternals = async (
  config: Promise<SanitizedConfig>,
): Promise<SanitizedConfig> => {
  const built = await config

  return {
    ...built,
    collections: built.collections.map(withInternalAccess),
    globals: built.globals.map(withInternalAccess),
  }
}
