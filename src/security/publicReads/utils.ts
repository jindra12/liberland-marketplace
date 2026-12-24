import type { CollectionBeforeOperationHook } from 'payload'
import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible'

import { isAdminUser } from '@/access/admin'
import { getClientKey, rateLimitResponse } from '@/security/utils'
import {
  PUBLIC_READ_MAX_DEPTH,
  PUBLIC_READ_MAX_LIMIT,
  REST_REQUESTS_PER_MINUTE,
} from './constants'
import type { ReadArguments } from './types'

const restLimiter = new RateLimiterMemory({ points: REST_REQUESTS_PER_MINUTE, duration: 60 })
const MEDIA_FILE_PATH = /^\/api\/[^/]+\/file\//

/** Payload reads a limit of 0, or paging switched off without a limit, as "every record". */
const asksForEveryRecord = (args: ReadArguments): boolean =>
  typeof args.limit === 'number' ? !(args.limit >= 1) : args.pagination === false

const boundReadArguments = (args: ReadArguments): ReadArguments => ({
  ...(asksForEveryRecord(args) || Number(args.limit) > PUBLIC_READ_MAX_LIMIT
    ? { limit: PUBLIC_READ_MAX_LIMIT, pagination: true }
    : {}),
  ...(Number(args.depth) > PUBLIC_READ_MAX_DEPTH ? { depth: PUBLIC_READ_MAX_DEPTH } : {}),
})

/**
 * Keeps one REST or GraphQL read to a page of records. The backend's own reads always say whether they override
 * access, so they are left alone, and so are administrators.
 */
export const boundPublicReads: CollectionBeforeOperationHook = ({
  args,
  operation,
  overrideAccess,
  req,
}) =>
  operation === 'read' && overrideAccess === undefined && !isAdminUser(req.user)
    ? { ...args, ...boundReadArguments(args) }
    : args

/** Counts REST requests per client. Media files are left out because every page loads many of them. */
export const limitRestRequest = async (request: Request): Promise<Response | null> => {
  if (MEDIA_FILE_PATH.test(new URL(request.url).pathname)) {
    return null
  }
  try {
    await restLimiter.consume(getClientKey(request.headers))
    return null
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      return rateLimitResponse(error)
    }
    throw error
  }
}
