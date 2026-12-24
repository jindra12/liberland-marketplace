import { createHmac } from 'node:crypto'
import type { PayloadRequest } from 'payload'
import { getNetworkKey } from '@/security/utils'
import { ANALYTICS_HEADER_MAX_LENGTH } from './constants'

const readHeader = (req: PayloadRequest, name: string): string | null =>
  req.headers.get(name)?.slice(0, ANALYTICS_HEADER_MAX_LENGTH) || null

/** Tells events of one network from those of others. The address is not stored and cannot be read back from this. */
export const getRequestNetwork = (req: PayloadRequest): string =>
  createHmac('sha256', req.payload.secret)
    .update(getNetworkKey(req.headers))
    .digest('hex')
    .slice(0, 16)

export const getAnalyticsRequestMetadata = (req: PayloadRequest & { ip?: string }) => {
  return {
    ip: req.ip,
    origin: readHeader(req, 'origin'),
    referer: readHeader(req, 'referer'),
    userAgent: readHeader(req, 'user-agent'),
  }
}
