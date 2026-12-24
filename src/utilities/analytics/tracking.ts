import type { PayloadRequest } from 'payload'
import { z } from 'zod'
import { trackAnalyticsEvent } from './locallytics'
import { normalizeSearchKey, SEARCH_EVENT_TYPE, searchEventMetadataSchema } from './search'
import { getAnalyticsRequestMetadata, getRequestNetwork } from './shared'

const stringIdSchema = z.union([z.number().finite(), z.string()]).transform(String).pipe(z.string().min(1).max(200))

export const analyticsTrackInputSchema = z.object({
  distinctId: stringIdSchema.optional(),
  metadata: z.record(z.string().max(100), z.json())
    .refine((metadata) => Object.keys(metadata).length <= 50, 'Too many analytics metadata fields.')
    .refine((metadata) => Buffer.byteLength(JSON.stringify(metadata)) <= 16384, 'Analytics metadata is too large.')
    .default({}),
  route: z.string().trim().min(1).max(2048).optional(),
  sessionId: stringIdSchema.optional(),
  type: z.string().trim().min(1).max(100),
})
  .superRefine((input, context) => {
    if (input.type !== SEARCH_EVENT_TYPE) {
      return
    }
    const parsed = searchEventMetadataSchema.safeParse(input.metadata)
    if (!parsed.success) {
      context.addIssue({ code: 'custom', message: z.prettifyError(parsed.error), path: ['metadata'] })
    }
  })
  // A search is stored with a normalized key, so the demand report can group spellings of the same search.
  .transform((input) => {
    if (input.type !== SEARCH_EVENT_TYPE) {
      return input
    }
    const { query } = searchEventMetadataSchema.parse(input.metadata)
    return {
      ...input,
      metadata: { ...input.metadata, query, searchKey: normalizeSearchKey(query) },
    }
  })

export type AnalyticsTrackInput = z.output<typeof analyticsTrackInputSchema>

export type AnalyticsTrackResult = {
  analytics: {
    distinctId: string
    eventId: null | string
    sessionId: string
  }
  success: true
}

const createGeneratedId = (prefix: 'anon' | 'sess') => `${prefix}_${crypto.randomUUID()}`

export const trackAnalyticsRequest = async ({
  input,
  req,
}: {
  input: AnalyticsTrackInput
  req: PayloadRequest
}): Promise<AnalyticsTrackResult> => {
  const { ip, origin, referer, userAgent } = getAnalyticsRequestMetadata(req)
  const authenticatedUserId =
    typeof req.user === 'object' && req.user?.id ? String(req.user.id) : undefined
  const distinctId = input.distinctId ?? authenticatedUserId ?? createGeneratedId('anon')
  const sessionId = input.sessionId ?? createGeneratedId('sess')
  const metadata = {
    ...input.metadata,
    ...(input.route ? { route: input.route } : {}),
    requestIp: ip,
    // The demand report counts the networks a search came from; nothing reads it on other events.
    requestNetwork: input.type === SEARCH_EVENT_TYPE ? getRequestNetwork(req) : undefined,
    requestOrigin: origin ?? undefined,
    requestReferer: referer ?? undefined,
    requestUserAgent: userAgent ?? undefined,
    sessionId,
  }

  const event = await trackAnalyticsEvent({
    authenticatedUserId,
    distinctId,
    metadata,
    requestIp: ip,
    sessionId,
    type: input.type,
  })

  return {
    analytics: {
      distinctId,
      eventId: event.id == null ? null : String(event.id),
      sessionId,
    },
    success: true,
  }
}
