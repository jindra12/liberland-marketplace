import { APIError, type Endpoint, type PayloadRequest } from 'payload'

import { limitBackendRequest, limitListingDraft } from '@/security/utils'
import { draftCompanyListing, findExistingListings } from './service'
import { formatWebsite, normalizeWebsite } from './utils'

const NO_STORE = { 'Cache-Control': 'no-store' }

const toErrorResponse = (req: PayloadRequest, error: unknown, action: string): Response => {
  if (error instanceof APIError && error.status < 500) {
    return Response.json({ error: error.message }, { status: error.status, headers: NO_STORE })
  }
  req.payload.logger.error({ err: error, msg: `Company listing ${action} failed` })
  return Response.json({ error: 'Listing is temporarily unavailable. Please retry.' }, { status: 500, headers: NO_STORE })
}

/** Rate-limits, runs the read and turns its result or error into JSON. */
const handle =
  (
    action: string,
    run: (req: PayloadRequest) => Promise<unknown>,
    limit: (req: PayloadRequest) => Promise<Response | null>,
  ): Endpoint['handler'] =>
  async (req) => {
    const limited = await limit(req)
    if (limited) {
      return limited
    }
    try {
      return Response.json(await run(req), { headers: NO_STORE })
    } catch (error) {
      return toErrorResponse(req, error, action)
    }
  }

const readWebsiteParam = (req: PayloadRequest): string => req.searchParams.get('website') ?? ''

/**
 * Public reads behind "list my business": a draft from the business's own homepage, and the listings this backend
 * already has for a website. Publishing and claiming are GraphQL mutations that need the owner's sign-in.
 */
export const companyListingEndpoints: Endpoint[] = [
  {
    path: '/company-listings/draft',
    method: 'get',
    handler: handle('draft', (req) => draftCompanyListing(req.payload, readWebsiteParam(req)), limitListingDraft),
  },
  {
    path: '/company-listings/existing',
    method: 'get',
    handler: handle(
      'lookup',
      async (req) => {
        const website = normalizeWebsite(readWebsiteParam(req))
        if (!website) {
          throw new APIError('Give the business website as an address such as www.example.com.', 400)
        }
        const formatted = formatWebsite(website)
        return { existing: await findExistingListings(req.payload, formatted), website: formatted }
      },
      limitBackendRequest,
    ),
  },
]
