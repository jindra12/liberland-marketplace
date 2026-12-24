/* THIS FILE WAS GENERATED AUTOMATICALLY BY PAYLOAD. */
/* DO NOT MODIFY IT BECAUSE IT COULD BE REWRITTEN AT ANY TIME. */
import config from '@payload-config'
import { GRAPHQL_POST } from '@payloadcms/next/routes'
import { withPublicGraphQLCache } from '@/graphql/publicResponseCache'
import { limitGraphQLRequest, prepareGraphQLRequest } from '@/graphql/requestLimits/utils'

export const dynamic = 'force-dynamic'

const graphqlPost = GRAPHQL_POST(config)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Origin, X-Requested-With, Content-Type, Accept, Authorization, Apollo-Require-Preflight, X-Apollo-Operation-Name, X-Cart-Secret',
}

const answerRequest = async (request: Request): Promise<Response> => {
  const prepared = await prepareGraphQLRequest(request)
  if (prepared.refusal) {
    return prepared.refusal
  }
  // Answers from the cache cost next to nothing, so only the other requests count towards the limit.
  return withPublicGraphQLCache(
    prepared.request,
    async (uncached) =>
      (await limitGraphQLRequest(uncached.headers, prepared.rootFields)) ?? graphqlPost(uncached),
  )
}

export const POST = async (request: Request): Promise<Response> => {
  const response = await answerRequest(request)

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
