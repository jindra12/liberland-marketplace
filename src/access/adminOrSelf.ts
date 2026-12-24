import type { Access, FieldAccess } from 'payload'

import { isAdminUser } from './admin'

export const adminOrSelf: Access = ({ req }) => {
  const { user } = req

  if (!user) return false
  if (user.role?.includes('admin')) return true
  if (!user.id) return false

  return {
    id: {
      equals: user.id,
    },
  }
}

/**
 * Lets users read a field on their own account only. Payload also calls this without a document to decide
 * whether `where` and `sort` may use the field, including through relationships; that is refused.
 */
export const adminOrSelfFieldAccess: FieldAccess = ({ doc, req }) =>
  isAdminUser(req.user) || Boolean(req.user?.id && doc?.id === req.user.id)
