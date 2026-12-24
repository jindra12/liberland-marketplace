import config from '@payload-config'
import { MaxBufferError } from 'get-stream'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'
import sharp, { type Metadata } from 'sharp'

import { runPublicTransfer } from '@/security/concurrency/utils'
import { PUBLIC_IMAGE_MAX_BYTES } from '@/security/constants'
import { fetchPublicResource } from '@/security/utils'
import { getServerSideURL } from '@/utilities/getURL'
import {
  MCP_MEDIA_AUTH_REQUIRED_MESSAGE,
  MCP_MEDIA_SOURCE_MESSAGE,
  MCP_MEDIA_UNSUPPORTED_MESSAGE,
} from './constants'
import { getMcpAccountRequest } from './graphql'
import type {
  McpMediaImageType,
  McpMediaSource,
  McpUploadMediaInput,
  McpUploadedMedia,
} from './types'
import { buildMediaFilename, getMcpImageType } from './utils'

/** Resolves the caller the same way the GraphQL tools do: the Poppy account, else the bearer token. */
const getUploadRequest = async (authorization?: string): Promise<PayloadRequest> => {
  const accountRequest = getMcpAccountRequest()
  if (accountRequest?.user) {
    return accountRequest
  }
  if (!authorization) {
    throw new Error(MCP_MEDIA_AUTH_REQUIRED_MESSAGE)
  }
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: new Headers({ authorization }) })
  if (!user) {
    throw new Error(MCP_MEDIA_AUTH_REQUIRED_MESSAGE)
  }
  return createLocalReq({ user }, payload)
}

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

const storeUpload = async (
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

export const uploadMediaForMcp = async (
  authorization: string | undefined,
  input: McpUploadMediaInput,
): Promise<McpUploadedMedia> => {
  // Authenticate before any download so anonymous callers cannot make the backend fetch URLs.
  const req = await getUploadRequest(authorization)
  // The turn lasts until the image is stored, because its bytes stay in memory until then.
  return runPublicTransfer(String(req.user?.id), () => storeUpload(req, input))
}
