import { APIError, type CollectionBeforeOperationHook, type Where } from 'payload'

import { isAdminUser } from '@/access/admin'

const MEDIA_LIST_MESSAGE =
  'Sign in to list your own uploads. The images of published items come with those items, and one image can be read by its id.'

/** Whether a filter asks for images whose ids the caller already has, as listings do for their own images. */
const namesImages = (where: Where): boolean => {
  const id = where.id

  return (
    (typeof id === 'object' && !Array.isArray(id) && ('equals' in id || 'in' in id)) ||
    (Array.isArray(where.and) && where.and.some(namesImages))
  )
}

/** Browsing the media library shows people their own uploads; administrators see all of it. */
export const limitMediaListing: CollectionBeforeOperationHook = ({
  args,
  operation,
  overrideAccess,
  req,
}) => {
  const isList =
    operation === 'count' ||
    operation === 'readDistinct' ||
    (operation === 'read' && !('id' in args && args.id))
  const where = ('where' in args && args.where) || {}

  if (!isList || overrideAccess || isAdminUser(req.user) || namesImages(where)) {
    return
  }

  if (!req.user) {
    throw new APIError(MEDIA_LIST_MESSAGE, 403, null, true)
  }

  return { ...args, where: { and: [where, { createdBy: { equals: req.user.id } }] } }
}
