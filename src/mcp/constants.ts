import { MCP_MAX_REQUEST_BYTES } from '@/security/constants'
import type { McpMediaImageType } from './types'

/** Inline base64 has to fit in one MCP request; larger images go through sourceUrl. */
export const MCP_MEDIA_BASE64_MAX_LENGTH = MCP_MAX_REQUEST_BYTES - 16 * 1024
export const MCP_MEDIA_FILENAME_MAX_LENGTH = 80
export const MCP_MEDIA_SOURCE_URL_MAX_LENGTH = 2048
export const MCP_MEDIA_AUTH_REQUIRED_MESSAGE = 'Log in to this backend before uploading media.'
export const MCP_MEDIA_SOURCE_MESSAGE =
  'Provide either sourceUrl, or base64 together with filename and mimeType.'
export const MCP_MEDIA_UNSUPPORTED_MESSAGE =
  'The file is not a supported image. Upload a JPEG, PNG, WebP, GIF, AVIF or SVG image.'

/** Formats as sharp reports them; AVIF is read as HEIF with AV1 compression. */
export const MCP_MEDIA_IMAGE_TYPES: McpMediaImageType[] = [
  { format: 'jpeg', extension: 'jpg', mimeType: 'image/jpeg' },
  { format: 'png', extension: 'png', mimeType: 'image/png' },
  { format: 'webp', extension: 'webp', mimeType: 'image/webp' },
  { format: 'gif', extension: 'gif', mimeType: 'image/gif' },
  { format: 'avif', extension: 'avif', mimeType: 'image/avif' },
  { format: 'svg', extension: 'svg', mimeType: 'image/svg+xml' },
]
