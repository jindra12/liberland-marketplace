import { MCP_MEDIA_IMAGE_TYPES } from '@/mcp/constants'

/** What the media library stores. APNG is a PNG that Payload reports under its own type. */
export const MEDIA_MIME_TYPES = [
  ...MCP_MEDIA_IMAGE_TYPES.map(({ mimeType }) => mimeType).filter(
    (mimeType) => mimeType !== 'image/svg+xml',
  ),
  'image/apng',
]
const MEGABYTE = 1024 * 1024
/** Phone photos are up to about 15 MB and 108 megapixels. */
export const MEDIA_MAX_MEGABYTES = 20
export const MEDIA_MAX_BYTES = MEDIA_MAX_MEGABYTES * MEGABYTE
/** One file plus the form fields sent with it. */
export const MEDIA_REQUEST_MAX_BYTES = MEDIA_MAX_BYTES + 2 * MEGABYTE
/** Width times height, over all frames of an animation. */
export const MEDIA_MAX_MEGAPIXELS = 120
/** What one account can add in a day, enough for 200 files of the largest size. */
export const MEDIA_DAILY_MEGABYTES = 4000
export const MEDIA_TOO_LARGE_MESSAGE = `The file is larger than ${MEDIA_MAX_MEGABYTES} MB. Upload a smaller image.`
/** Longest side of the PNG that an SVG drawing is stored as. */
export const SVG_RENDER_SIZE = 1024
export const SVG_RENDER_TIMEOUT_SECONDS = 10
export const MEDIA_FILE_REQUIRED_MESSAGE =
  'Attach the image itself: send it as the multipart form field "file", or give its address as sourceUrl to the MCP tool upload_media.'
