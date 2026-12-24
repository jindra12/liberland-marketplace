import { APIError, type CollectionBeforeChangeHook } from 'payload'

import { isAdminUser } from '@/access/admin'

/** While only administrators may add content, only they can make a private company public. */
export const keepCompanyPrivate: CollectionBeforeChangeHook = ({ data, originalDoc, req }) => {
  if (
    process.env.BLOCK_NON_ADMIN_CONTENT_CREATION === 'true' &&
    req.user &&
    !isAdminUser(req.user) &&
    originalDoc?.isPrivate === true &&
    data.isPrivate !== true
  ) {
    throw new APIError(
      'Only an administrator can make this company public on this server. Leave isPrivate enabled, or ask the administrator.',
      403,
      null,
      true,
    )
  }

  return data
}
