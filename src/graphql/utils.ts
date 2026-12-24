import type { GraphQLOutputType } from 'graphql'
import { APIError, type PayloadRequest } from 'payload'
import type { BackendFeature } from '@/security/types'
import { limitBackendRequest } from '@/security/utils'

/** Keep the same request budget and cache policy as the public HTTP handlers. */
export const protectGraphQLRequest = async (req: PayloadRequest, feature?: BackendFeature) => {
  req.responseHeaders ||= new Headers()
  req.responseHeaders.set('Cache-Control', 'no-store')
  const limited = await limitBackendRequest(req, feature)
  if (limited) {
    limited.headers.forEach((value, name) => req.responseHeaders!.set(name, value))
    throw new APIError('Backend request limit reached. Please retry later.', limited.status)
  }
}

/** Look up a type Payload already generated, such as the `Post` doc type, by its Query field name. */
export const getExistingQueryFieldType = ({
  fields,
  name,
}: {
  fields: Record<string, unknown>
  name: string
}): GraphQLOutputType => {
  const field = fields[name]

  if (!field || typeof field !== 'object' || !('type' in field)) {
    throw new Error(`Missing GraphQL field: ${name}`)
  }

  return (field as { type: GraphQLOutputType }).type
}
