import type { CollectionBeforeChangeHook, CollectionConfig, Config } from 'payload'

import { createdByField } from '@/fields/createdByField'
import { isAdminUser } from '@/access/admin'
import { onlyOwnVersionsOrAdmin } from '@/access/onlyOwnDocsOrAdmin'
import { checkDraftFilter } from '@/hooks/checkDraftFilter'
import { guardCompanyOwnershipChange, guardCompanyOwnershipDelete } from '@/ownership/hooks'

const getRelationshipID = (value: unknown): string | null => {
  if (!value) return null

  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)

  if (typeof value === 'object') {
    const relation = value as { id?: unknown; value?: unknown }

    if (typeof relation.id === 'string') return relation.id
    if (typeof relation.id === 'number') return String(relation.id)
    if (typeof relation.value === 'string') return relation.value
    if (typeof relation.value === 'number') return String(relation.value)
  }

  return null
}

const setCreatedBy: CollectionBeforeChangeHook = ({ operation, data, req, originalDoc }) => {
  const next = { ...data }
  const requestUserID = getRelationshipID(req.user?.id)
  const originalCreatedByID = getRelationshipID(originalDoc?.createdBy)

  if (operation === 'create') {
    next.createdBy = requestUserID
    return next
  }

  // Preserve original owner, but self-heal legacy documents that never had createdBy.
  next.createdBy = originalCreatedByID ?? requestUserID
  return next
}

/** Sellers always own the products they add; administrators and server code may name another owner. */
const setProductCreatedBy: CollectionBeforeChangeHook = (args) =>
  !args.req.user || isAdminUser(args.req.user) ? args.data : setCreatedBy(args)

export const addCreatedBy = (config: Config): Config => ({
  ...config,
  collections: (config.collections ?? []).map((collection: CollectionConfig) => {
    if (collection.slug === 'users') return collection

    const fields = collection.fields ?? []
    const hasCreatedBy = fields.some(
      (f) => typeof f === 'object' && f !== null && 'name' in f && f.name === 'createdBy',
    )

    return {
      ...collection,
      fields: hasCreatedBy ? fields : [createdByField, ...fields],
      hooks: {
        ...collection.hooks,
        beforeChange: [setCreatedBy, ...(collection.hooks?.beforeChange ?? [])],
      },
    }
  }),
})

/** Run after plugins that add versioned collections, including ecommerce products. */
export const protectHistoricalVersions = (config: Config): Config => ({
  ...config,
  collections: config.collections?.map((collection) => ({
    ...collection,
    hooks: {
      ...collection.hooks,
      beforeChange: [
        guardCompanyOwnershipChange,
        // The ecommerce plugin adds products after `addCreatedBy` has run.
        ...(collection.slug === 'products' ? [setProductCreatedBy] : []),
        ...(collection.hooks?.beforeChange ?? []),
      ],
      beforeDelete: [guardCompanyOwnershipDelete, ...(collection.hooks?.beforeDelete ?? [])],
      beforeOperation: [
        ...(collection.hooks?.beforeOperation ?? []),
        ...(collection.versions ? [checkDraftFilter] : []),
      ],
    },
    access: {
      ...collection.access,
      ...(collection.versions ? { readVersions: onlyOwnVersionsOrAdmin } : {}),
    },
  })),
})
