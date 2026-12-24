import sharp, { type Metadata } from 'sharp'

import { getMcpImageType } from '@/mcp/utils'
import { MEDIA_MAX_MEGAPIXELS, SVG_RENDER_SIZE, SVG_RENDER_TIMEOUT_SECONDS } from './constants'
import type { MediaImage } from './types'

const POINTS_PER_INCH = 72

const readMetadata = async (data: Buffer): Promise<Metadata | null> => {
  try {
    return await sharp(data).metadata()
  } catch {
    return null
  }
}

const drawSvg = async (data: Buffer, { height, width }: Metadata): Promise<MediaImage | null> => {
  const density = (POINTS_PER_INCH * SVG_RENDER_SIZE) / Math.max(width, height)

  try {
    const drawing = await sharp(data, { density: Math.min(Math.max(density, 1), 100_000) })
      .resize({
        width: SVG_RENDER_SIZE,
        height: SVG_RENDER_SIZE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .timeout({ seconds: SVG_RENDER_TIMEOUT_SECONDS })
      .png()
      .toBuffer()
    return { data: drawing, extension: 'png', mimeType: 'image/png' }
  } catch {
    return null
  }
}

/**
 * Tells an image's format from its content, whatever its name or declared type.
 * SVG drawings come back as PNG; anything the media library does not store, or too large to resize, gives null.
 */
export const readMediaImage = async (data: Buffer): Promise<MediaImage | null> => {
  const metadata = await readMetadata(data)
  const imageType = metadata ? getMcpImageType(metadata) : undefined

  if (!metadata || !imageType) {
    return null
  }

  if (imageType.format === 'svg') {
    return drawSvg(data, metadata)
  }

  return metadata.width * metadata.height * (metadata.pages ?? 1) > MEDIA_MAX_MEGAPIXELS * 1_000_000
    ? null
    : { data, extension: imageType.extension, mimeType: imageType.mimeType }
}
