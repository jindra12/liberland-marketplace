import type { Endpoint } from 'payload'
import { isAdminUser } from '@/access/admin'
import {
  getSearchDemandData,
  parseSearchDemandDays,
  parseSearchDemandLimit,
} from '@/utilities/analytics/searchDemand'

/** GET /api/analytics/search-demand?days=30&limit=25: what people and agents search for, and what finds nothing. Admins only. */
export const analyticsSearchDemandEndpoint: Endpoint = {
  path: '/analytics/search-demand',
  method: 'get',
  handler: async (req) => {
    if (!isAdminUser(req.user)) {
      return Response.json({ error: 'Admins only.' }, { status: 403 })
    }
    const data = await getSearchDemandData({
      days: parseSearchDemandDays(req.searchParams.get('days')),
      limit: parseSearchDemandLimit(req.searchParams.get('limit')),
    })
    return Response.json(data, { headers: { 'Cache-Control': 'no-store' } })
  },
}
