import path from 'path'
import { APIError, type CollectionBeforeOperationHook } from 'payload'

import { MCP_MEDIA_UNSUPPORTED_MESSAGE } from '@/mcp/constants'
import { MEDIA_FILE_REQUIRED_MESSAGE } from '@/media/constants'
import { readMediaImage } from '@/media/utils'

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

  const image = await readMediaImage(file.data)

  if (!image) {
    throw new APIError(MCP_MEDIA_UNSUPPORTED_MESSAGE, 400, null, true)
  }

  req.file = {
    ...file,
    data: image.data,
    mimetype: image.mimeType,
    name: `${path.parse(file.name).name || 'image'}.${image.extension}`,
    size: image.data.byteLength,
  }
}
