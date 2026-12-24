import config from '@payload-config'
import { GRAPHQL_POST } from '@payloadcms/next/routes'
import { getMcpClientHeaders } from './clientHeaders'
import type { McpGraphQLError, McpGraphQLResult, McpJsonObject, McpJsonValue } from './types'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { PayloadRequest, SanitizedConfig } from 'payload'
import { configToSchema } from '@payloadcms/graphql'
import { isObjectType } from 'graphql'
import { createHandler } from 'graphql-http/lib/use/fetch'
import { getServerSideURL } from '@/utilities/getURL'
import { CART_SECRET_HEADER, CLIENT_ADDRESS_HEADERS } from '@/security/constants'

const graphqlPost = GRAPHQL_POST(config)
const accountRequests = new AsyncLocalStorage<PayloadRequest>()
const schemas = new WeakMap<SanitizedConfig, ReturnType<typeof configToSchema>>()

const getSchema = (resolvedConfig: SanitizedConfig) => {
  const existing = schemas.get(resolvedConfig)
  if (existing) {
    return existing
  }
  const compiled = configToSchema(resolvedConfig)
  schemas.set(resolvedConfig, compiled)
  return compiled
}

export const getGraphQLArgumentType = async (options: {
  operation: 'query' | 'mutation'
  field: string
  argument: string
}): Promise<string> => {
  const { schema } = getSchema(await config)
  const operation = options.operation === 'query' ? schema.getQueryType() : schema.getMutationType()
  const input = operation
    ?.getFields()
    [options.field]?.args.find((argument) => argument.name === options.argument)
  if (!input) {
    throw new Error(`The backend does not expose ${options.field}(${options.argument}).`)
  }
  return input.type.toString()
}

/** Whether a generated GraphQL object type has a field, e.g. `_status` on collections with drafts. */
export const hasGraphQLField = async (options: { type: string; field: string }): Promise<boolean> => {
  const { schema } = getSchema(await config)
  const type = schema.getType(options.type)
  return isObjectType(type) && options.field in type.getFields()
}

export const withMcpAccountRequest = <T>(
  request: PayloadRequest,
  run: () => Promise<T>,
): Promise<T> => accountRequests.run(request, run)

/** The verified Poppy account request for this call, when the adapter supplied one. */
export const getMcpAccountRequest = (): PayloadRequest | undefined => accountRequests.getStore()

/** Payload names the invalid fields in the message and says why in the extensions; agents need both to fix the input. */
const describeGraphQLError = (error: McpGraphQLError): string => {
  const reasons = (error.extensions?.data?.errors ?? [])
    .filter((fieldError) => fieldError.message)
    .map((fieldError) => `${fieldError.path ?? fieldError.label}: ${fieldError.message}`)
  return reasons.length > 0 ? `${error.message ?? 'Invalid input.'} (${reasons.join(' ')})` : (error.message ?? '')
}

export const executeGraphQL = async <T = Record<string, McpJsonValue | undefined>>({
  authorization,
  query,
  variables,
  cartSecret,
}: {
  authorization?: string
  query: string
  variables?: McpJsonObject
  cartSecret?: string
}): Promise<T> => {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (authorization) headers.set('Authorization', authorization)
  if (cartSecret) headers.set(CART_SECRET_HEADER, cartSecret)
  CLIENT_ADDRESS_HEADERS.forEach((name) => {
    const address = getMcpClientHeaders()?.get(name)
    if (address) headers.set(name, address)
  })

  const request = new Request(new URL('/api/graphql', getServerSideURL()), {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables }),
  })
  const accountRequest = accountRequests.getStore()
  // Only the verified Poppy adapter supplies this process-local request. Native
  // Payload GraphQL resolvers retain their access checks; no bypass token is minted.
  const response = accountRequest
    ? await executeAccountGraphQL(request, accountRequest)
    : await graphqlPost(request)
  const result = (await response.json()) as McpGraphQLResult
  if (!response.ok || result.errors?.length) {
    throw new Error(
      result.errors
        ?.map(describeGraphQLError)
        .filter(Boolean)
        .join('; ') || 'GraphQL request failed.',
    )
  }
  return (result.data ?? {}) as T
}

const executeAccountGraphQL = async (request: Request, req: PayloadRequest): Promise<Response> => {
  const compiled = getSchema(req.payload.config)
  const cartSecret = request.headers.get(CART_SECRET_HEADER)
  const headers = new Headers(req.headers)
  if (cartSecret) headers.set(CART_SECRET_HEADER, cartSecret)
  return createHandler({
    schema: compiled.schema,
    context: {
      req: cartSecret ? { ...req, headers } : req,
      headers: {},
    },
    validationRules: (_, args, rules) => rules.concat(compiled.validationRules(args)),
  })(request)
}
