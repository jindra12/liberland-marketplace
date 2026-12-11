import type { FieldAccess } from 'payload'

import { isAdminUser } from '@/access/admin'

const relationId = (value: unknown): string | null => {
  if (typeof value === 'string') {
    return value
  }
  if (value && typeof value === 'object' && 'id' in value) {
    return String(value.id)
  }
  return null
}

/**
 * Calendar links from Airbnb and other sites carry a private token: anyone holding one can read the booking
 * calendar. Only the rent's owner and admins see them.
 */
export const canReadCalendarImports: FieldAccess = async ({ doc, req }) => {
  if (isAdminUser(req.user)) {
    return true
  }
  if (!req.user?.id || !doc) {
    return false
  }
  if (relationId(doc.createdBy) === String(req.user.id)) {
    return true
  }
  const companyId = relationId(doc.company)
  if (!companyId) {
    return false
  }
  const company = await req.payload.findByID({
    collection: 'companies',
    id: companyId,
    depth: 0,
    overrideAccess: true,
    disableErrors: true,
    select: { createdBy: true },
    req,
  })
  return relationId(company?.createdBy) === String(req.user.id)
}
