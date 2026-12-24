import type { PayloadRequest } from 'payload'
import { ANALYTICS_HEADER_MAX_LENGTH } from './constants'

const readHeader = (req: PayloadRequest, name: string): string | null =>
  req.headers.get(name)?.slice(0, ANALYTICS_HEADER_MAX_LENGTH) || null

export const getAnalyticsRequestMetadata = (req: PayloadRequest & { ip?: string }) => {
  return {
    ip: req.ip,
    origin: readHeader(req, 'origin'),
    referer: readHeader(req, 'referer'),
    userAgent: readHeader(req, 'user-agent'),
  }
}
