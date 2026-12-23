/* THIS FILE WAS GENERATED AUTOMATICALLY BY PAYLOAD. */
/* DO NOT MODIFY IT BECAUSE IT COULD BE REWRITTEN AT ANY TIME. */
import config from '@payload-config'
import { GRAPHQL_POST } from '@payloadcms/next/routes'
import { withPublicGraphQLCache } from '@/graphql/publicResponseCache'

export const dynamic = 'force-dynamic'

const graphqlPost = GRAPHQL_POST(config)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Origin, X-Requested-With, Content-Type, Accept, Authorization, Apollo-Require-Preflight, X-Apollo-Operation-Name, X-Cart-Secret',
}

export const POST = async (request: Request): Promise<Response> => {
  const response = await withPublicGraphQLCache(request, graphqlPost)

  Object.entries(corsHeaders).forEach(([key, value]) => {
    response.headers.set(key, value)
  })

  return response
}

export const OPTIONS = async (): Promise<Response> => {
  return new Response(null, {
    headers: {
      ...corsHeaders,
      // Lets browsers reuse the preflight instead of sending one before every query (Chrome caps it at 2h).
      'Access-Control-Max-Age': '86400',
    },
    status: 204,
  })
}
