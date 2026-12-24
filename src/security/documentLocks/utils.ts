import type { Access, CollectionBeforeOperationHook, PayloadRequest, SanitizedConfig } from 'payload'

import { adminOnly, isAdminUser } from '@/access/admin'
import type { PayloadLockedDocument } from '@/payload-types'
import { toStringID } from '@/utilities/toStringID'

const LOCKS = 'payload-locked-documents'

/**
 * A lock tells people in the admin panel that someone else is editing, and they can take over. It never refuses a
 * change by someone who may edit the record, which is how GraphQL and the Local API already treat locks.
 */
export const saveDespiteLocks: CollectionBeforeOperationHook = ({ args, operation }) =>
  operation === 'update' || operation === 'delete' ? { ...args, overrideLock: true } : args

const isRequester = (req: PayloadRequest, owner: unknown): boolean =>
  Boolean(req.user) && toStringID(owner) === String(req.user?.id)

const ownsLockedRecord = async (
  req: PayloadRequest,
  document: PayloadLockedDocument['document'],
): Promise<boolean> => {
  const id = toStringID(document?.value)
  if (!document || !id) {
    return false
  }
  const record = await req.payload.findByID({
    collection: document.relationTo,
    depth: 0,
    disableErrors: true,
    id,
    overrideAccess: true,
  })
  return Boolean(record && 'createdBy' in record && isRequester(req, record.createdBy))
}

/** People may change their own locks, and those on the records they own. */
const canChangeLock = async (req: PayloadRequest, id?: number | string): Promise<boolean> => {
  if (!req.user || !id) {
    return false
  }
  const lock = await req.payload.findByID({
    collection: LOCKS,
    depth: 0,
    disableErrors: true,
    id: String(id),
    overrideAccess: true,
  })
  return Boolean(
    lock && (isRequester(req, lock.user.value) || (await ownsLockedRecord(req, lock.document))),
  )
}

export const removeLockAccess: Access = async ({ id, req }) =>
  isAdminUser(req.user) || canChangeLock(req, id)

/** Taking over a lock puts the requester's own name on it and changes nothing else. */
export const takeOverLockAccess: Access<PayloadLockedDocument> = async ({ data, id, req }) =>
  isAdminUser(req.user) ||
  (Object.keys(data ?? {}).every((field) => field === 'user') &&
    (!data?.user || isRequester(req, data.user.value)) &&
    canChangeLock(req, id))

/** Payload adds the lock collection after all plugins ran, so its access rules are set on the finished config. */
export const restrictDocumentLocks = async (
  config: Promise<SanitizedConfig>,
): Promise<SanitizedConfig> => {
  const built = await config
  return {
    ...built,
    collections: built.collections.map((collection) =>
      collection.slug === LOCKS
        ? {
            ...collection,
            access: {
              ...collection.access,
              // The admin panel creates its locks on the server, without these rules.
              create: adminOnly,
              delete: removeLockAccess,
              update: takeOverLockAccess,
            },
          }
        : collection,
    ),
  }
}
