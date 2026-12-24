import { MCP_MEDIA_IMAGE_TYPES } from '@/mcp/constants'

/** What the media library stores. APNG is a PNG that Payload reports under its own type. */
export const MEDIA_MIME_TYPES = [
  ...MCP_MEDIA_IMAGE_TYPES.map(({ mimeType }) => mimeType).filter(
    (mimeType) => mimeType !== 'image/svg+xml',
  ),
  'image/apng',
]
/** Longest side of the PNG that an SVG drawing is stored as. */
export const SVG_RENDER_SIZE = 1024
export const SVG_RENDER_TIMEOUT_SECONDS = 10
export const MEDIA_FILE_REQUIRED_MESSAGE =
  'Attach the image itself: send it as the multipart form field "file", or give its address as sourceUrl to the MCP tool upload_media.'
