import path from 'path'
import { APIError, type CollectionBeforeOperationHook } from 'payload'

import { MCP_MEDIA_UNSUPPORTED_MESSAGE } from '@/mcp/constants'
import {
  MEDIA_DAILY_MEGABYTES,
  MEDIA_FILE_REQUIRED_MESSAGE,
  MEDIA_MAX_BYTES,
  MEDIA_MAX_MEGAPIXELS,
  MEDIA_TOO_LARGE_MESSAGE,
} from '@/media/constants'
import { readMediaImage } from '@/media/utils'
import { createActionQuota } from '@/security/quota/utils'

const consumeStorage = createActionQuota({
  action: 'media-storage',
  points: MEDIA_DAILY_MEGABYTES,
  durationSeconds: 24 * 60 * 60,
})

/** Stores every upload under the type and file extension of its content. */
export const prepareMediaFile: CollectionBeforeOperationHook = async ({
  args,
  operation,
  overrideAccess,
  req,
}) => {
  // Callers without an account are refused by the access rules that run next.
  if ((operation !== 'create' && operation !== 'update') || (!overrideAccess && !req.user)) {
    return
  }

  const { file } = req

  if (!file) {
    const isDuplicate = 'duplicateFromID' in args && Boolean(args.duplicateFromID)
    if (operation === 'create' && !overrideAccess && !isDuplicate) {
      throw new APIError(MEDIA_FILE_REQUIRED_MESSAGE, 400, null, true)
    }
    return
  }

  if (file.data.byteLength > MEDIA_MAX_BYTES) {
    throw new APIError(MEDIA_TOO_LARGE_MESSAGE, 413, null, true)
  }
  // Administrators and the marketplace's own bot are not counted.
  if (req.user && !req.user.bot) {
    await consumeStorage(req, Math.ceil(file.data.byteLength / (1024 * 1024)))
  }

  const image = await readMediaImage(file.data)

  if (!image) {
    throw new APIError(
      `${MCP_MEDIA_UNSUPPORTED_MESSAGE} It can have up to ${MEDIA_MAX_MEGAPIXELS} megapixels.`,
      400,
      null,
      true,
    )
  }

  req.file = {
    ...file,
    data: image.data,
    mimetype: image.mimeType,
    name: `${path.parse(file.name).name || 'image'}.${image.extension}`,
    size: image.data.byteLength,
  }
}
