import type { Metadata } from 'sharp'
import { MCP_MEDIA_FILENAME_MAX_LENGTH, MCP_MEDIA_IMAGE_TYPES } from './constants'
import type { McpMediaImageType } from './types'

export const getMcpImageType = (
  metadata: Pick<Metadata, 'compression' | 'format'>,
): McpMediaImageType | undefined => {
  const format =
    metadata.format === 'heif' && metadata.compression === 'av1' ? 'avif' : metadata.format
  return MCP_MEDIA_IMAGE_TYPES.find((imageType) => imageType.format === format)
}

/** Keeps a readable stem from a file name or URL path and gives it the detected extension. */
export const buildMediaFilename = (source: string, extension: string): string => {
  const stem = (source.split(/[\\/]/).pop() ?? '')
    .replace(/\.[^.]*$/, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .slice(0, MCP_MEDIA_FILENAME_MAX_LENGTH)
    .replace(/^-+|-+$/g, '')
  return `${stem || 'image'}.${extension}`
}
