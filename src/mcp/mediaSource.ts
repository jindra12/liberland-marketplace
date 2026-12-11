import { MaxBufferError } from 'get-stream'
import type { PayloadRequest } from 'payload'
import sharp, { type Metadata } from 'sharp'

import { PUBLIC_IMAGE_MAX_BYTES } from '@/security/constants'
import { fetchPublicResource } from '@/security/utils'
import { getServerSideURL } from '@/utilities/getURL'
import { MCP_MEDIA_SOURCE_MESSAGE, MCP_MEDIA_UNSUPPORTED_MESSAGE } from './constants'
import type { McpMediaImageType, McpMediaSource, McpUploadMediaInput, McpUploadedMedia } from './types'
import { buildMediaFilename, getMcpImageType } from './utils'

// Kept apart from media.ts, which reads the Payload config, so payload.config can import this without a cycle.
const downloadImage = async (sourceUrl: string): Promise<McpMediaSource> => {
  try {
    const resource = await fetchPublicResource(sourceUrl, PUBLIC_IMAGE_MAX_BYTES)
    if (!resource.response.ok) {
      throw new Error(`The image download failed with HTTP ${resource.response.status}.`)
    }
    return { data: Buffer.from(resource.bytes), name: new URL(sourceUrl).pathname }
  } catch (error) {
    if (error instanceof MaxBufferError) {
      throw new Error(`The image is larger than ${PUBLIC_IMAGE_MAX_BYTES} bytes.`)
    }
    throw error
  }
}

const readUploadSource = async (input: McpUploadMediaInput): Promise<McpMediaSource> => {
  if (input.sourceUrl && !input.base64) {
    return downloadImage(input.sourceUrl)
  }
  if (input.base64 && input.filename && input.mimeType && !input.sourceUrl) {
    return { data: Buffer.from(input.base64, 'base64'), name: input.filename }
  }
  throw new Error(MCP_MEDIA_SOURCE_MESSAGE)
}

const readImageMetadata = async (data: Buffer): Promise<Metadata> => {
  try {
    return await sharp(data).metadata()
  } catch (error) {
    throw new Error(MCP_MEDIA_UNSUPPORTED_MESSAGE, { cause: error })
  }
}

/** Reads the real format from the bytes, so a declared type or URL extension cannot smuggle in a non-image. */
const readImageType = async (data: Buffer): Promise<McpMediaImageType> => {
  const imageType = getMcpImageType(await readImageMetadata(data))
  if (!imageType) {
    throw new Error(MCP_MEDIA_UNSUPPORTED_MESSAGE)
  }
  return imageType
}

/** Stores an image in the media library as req.user. Callers must authenticate req before calling. */
export const createMediaFromSource = async (
  req: PayloadRequest,
  input: McpUploadMediaInput,
): Promise<McpUploadedMedia> => {
  const source = await readUploadSource(input)
  const imageType = await readImageType(source.data)
  const media = await req.payload.create({
    collection: 'media',
    data: input.alt ? { alt: input.alt } : {},
    file: {
      data: source.data,
      mimetype: imageType.mimeType,
      name: buildMediaFilename(source.name, imageType.extension),
      size: source.data.byteLength,
    },
    overrideAccess: false,
    req,
    user: req.user,
  })
  return {
    id: media.id,
    url: media.url ? new URL(media.url, getServerSideURL()).toString() : null,
    filename: media.filename ?? null,
    mimeType: media.mimeType ?? null,
    filesize: media.filesize ?? null,
    width: media.width ?? null,
    height: media.height ?? null,
    alt: media.alt ?? null,
  }
}
