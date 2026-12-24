import type { CollectionBeforeOperationHook } from 'payload'

import { MEDIA_UPLOADS_PER_HOUR } from '@/security/constants'
import { createActionQuota } from '@/security/quota/utils'

const consumeUploadQuota = createActionQuota({
  action: 'media-upload',
  durationSeconds: 3600,
  points: MEDIA_UPLOADS_PER_HOUR,
})

/** Counts new files per account, however they arrive. Administrators and the marketplace's own bot are not limited. */
export const limitMediaUploads: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
  if (operation === 'create' && req.user && !req.user.bot) {
    await consumeUploadQuota(req)
  }
  return args
}
