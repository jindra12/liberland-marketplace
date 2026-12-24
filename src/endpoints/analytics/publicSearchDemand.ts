import type { Endpoint } from 'payload'

import { limitBackendRequest } from '@/security/utils'
import { getPublicSearchDemand } from '@/utilities/analytics/publicSearchDemand'
import { parseSearchDemandDays } from '@/utilities/analytics/searchDemand'

/**
 * GET /api/analytics/search-demand/public?days=30: what people and agents search the marketplace for, and which of
 * those searches still find nothing. Public; searches with no words, or that look like contact details, links or
 * identifiers, are left out.
 */
export const publicSearchDemandEndpoint: Endpoint = {
  path: '/analytics/search-demand/public',
  method: 'get',
  handler: async (req) => {
    const limited = await limitBackendRequest(req, 'analytics')
    if (limited) {
      return limited
    }
    const data = await getPublicSearchDemand(req.payload, parseSearchDemandDays(req.searchParams.get('days')))
    return Response.json(data, { headers: { 'Cache-Control': 'public, max-age=300' } })
  },
}
