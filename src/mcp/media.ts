import config from '@payload-config'
import { createLocalReq, getPayload, type PayloadRequest } from 'payload'

import { MCP_MEDIA_AUTH_REQUIRED_MESSAGE } from './constants'
import { getMcpAccountRequest } from './graphql'
import { createMediaFromSource } from './mediaSource'
import type { McpUploadMediaInput, McpUploadedMedia } from './types'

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

export const uploadMediaForMcp = async (
  authorization: string | undefined,
  input: McpUploadMediaInput,
): Promise<McpUploadedMedia> => {
  // Authenticate before any download so anonymous callers cannot make the backend fetch URLs.
  const req = await getUploadRequest(authorization)
  return createMediaFromSource(req, input)
}
