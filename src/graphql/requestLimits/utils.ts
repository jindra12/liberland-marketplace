import {
  GraphQLError,
  Kind,
  parse,
  type DocumentNode,
  type FragmentDefinitionNode,
  type OperationDefinitionNode,
  type SelectionNode,
  type SelectionSetNode,
} from 'graphql'
import type { JsonValue } from 'payload'
import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible'

import { readBoundedText } from '@/security/requestBody/utils'
import { getClientKey } from '@/security/utils'
import {
  GRAPHQL_MAX_DEPTH,
  GRAPHQL_MAX_FIELDS,
  GRAPHQL_MAX_REQUEST_BYTES,
  GRAPHQL_MAX_ROOT_FIELDS,
  GRAPHQL_MAX_TOKENS,
  GRAPHQL_ROOT_FIELDS_PER_MINUTE,
} from './constants'
import type { PreparedGraphQLRequest, QuerySize } from './types'

const rootFieldLimiter = new RateLimiterMemory({
  points: GRAPHQL_ROOT_FIELDS_PER_MINUTE,
  duration: 60,
})

const NOTHING: QuerySize = { depth: 0, fields: 0, rootFields: 0 }

const graphQLErrorResponse = (error: {
  code: string
  headers?: Record<string, string>
  message: string
  retryAfter?: number
  status: number
}): Response =>
  Response.json(
    {
      errors: [
        {
          message: error.message,
          extensions: {
            code: error.code,
            retryAfter: error.retryAfter,
            statusCode: error.status,
          },
        },
      ],
    },
    { status: error.status, headers: error.headers },
  )

/** Measures the largest operation of a document. Each fragment is measured once, however often it is used. */
export const measureQuery = (document: DocumentNode): QuerySize => {
  const fragments = new Map(
    document.definitions
      .filter(
        (definition): definition is FragmentDefinitionNode =>
          definition.kind === Kind.FRAGMENT_DEFINITION,
      )
      .map((fragment) => [fragment.name.value, fragment]),
  )
  const measured = new Map<string, QuerySize>()

  const measureFragment = (name: string): QuerySize => {
    const known = measured.get(name)
    const fragment = fragments.get(name)
    if (known || !fragment) {
      return known ?? NOTHING
    }
    // A fragment that contains itself counts as empty here; GraphQL's own validation rejects it.
    measured.set(name, NOTHING)
    const size = measureSelections(fragment.selectionSet)
    measured.set(name, size)
    return size
  }

  const measureSelection = (selection: SelectionNode): QuerySize => {
    if (selection.kind === Kind.FRAGMENT_SPREAD) {
      return measureFragment(selection.name.value)
    }
    const nested = selection.selectionSet ? measureSelections(selection.selectionSet) : NOTHING
    return selection.kind === Kind.INLINE_FRAGMENT
      ? nested
      : { depth: nested.depth + 1, fields: nested.fields + 1, rootFields: 1 }
  }

  const measureSelections = (selectionSet: SelectionSetNode): QuerySize =>
    selectionSet.selections.map(measureSelection).reduce(
      (total, size) => ({
        depth: Math.max(total.depth, size.depth),
        fields: total.fields + size.fields,
        rootFields: total.rootFields + size.rootFields,
      }),
      NOTHING,
    )

  return document.definitions
    .filter(
      (definition): definition is OperationDefinitionNode =>
        definition.kind === Kind.OPERATION_DEFINITION,
    )
    .map((operation) => measureSelections(operation.selectionSet))
    .reduce(
      (largest, size) => ({
        depth: Math.max(largest.depth, size.depth),
        fields: Math.max(largest.fields, size.fields),
        rootFields: Math.max(largest.rootFields, size.rootFields),
      }),
      NOTHING,
    )
}

const describeExcess = (size: QuerySize): string | null => {
  if (size.depth > GRAPHQL_MAX_DEPTH) {
    return `This query nests ${size.depth} levels deep; the limit is ${GRAPHQL_MAX_DEPTH}. Read the inner records in a second query.`
  }
  if (size.rootFields > GRAPHQL_MAX_ROOT_FIELDS) {
    return `This query has ${size.rootFields} root fields; the limit is ${GRAPHQL_MAX_ROOT_FIELDS}. Split it into several requests.`
  }
  return size.fields > GRAPHQL_MAX_FIELDS
    ? `This query selects ${size.fields} fields; the limit is ${GRAPHQL_MAX_FIELDS}. Select fewer fields or split it into several requests.`
    : null
}

const readQuery = (text: string): string | null => {
  try {
    const body: JsonValue = JSON.parse(text)
    return body && typeof body === 'object' && 'query' in body && typeof body.query === 'string'
      ? body.query
      : null
  } catch {
    return null
  }
}

const measureText = (query: string): { excess: string | null; rootFields: number } => {
  try {
    const size = measureQuery(parse(query, { maxTokens: GRAPHQL_MAX_TOKENS, noLocation: true }))
    return { excess: describeExcess(size), rootFields: Math.max(1, size.rootFields) }
  } catch (error) {
    // Payload's handler explains every other syntax error itself.
    const isTooLong =
      error instanceof GraphQLError && error.message.includes(`${GRAPHQL_MAX_TOKENS} tokens`)
    return {
      excess: isTooLong
        ? `This query has more than ${GRAPHQL_MAX_TOKENS} tokens. Send long values as variables, or split it into several requests.`
        : null,
      rootFields: 1,
    }
  }
}

/** Reads a GraphQL request without holding more than the limit, and refuses a query no client of ours needs. */
export const prepareGraphQLRequest = async (request: Request): Promise<PreparedGraphQLRequest> => {
  const text = await readBoundedText(request, GRAPHQL_MAX_REQUEST_BYTES)
  if (text === null) {
    return {
      refusal: graphQLErrorResponse({
        code: 'REQUEST_TOO_LARGE',
        message: `The request body must not exceed ${GRAPHQL_MAX_REQUEST_BYTES} bytes. Upload files through /api/media.`,
        status: 413,
      }),
    }
  }
  const query = readQuery(text)
  const { excess, rootFields } = query === null ? { excess: null, rootFields: 1 } : measureText(query)
  if (excess) {
    return { refusal: graphQLErrorResponse({ code: 'QUERY_TOO_LARGE', message: excess, status: 400 }) }
  }
  return {
    request: new Request(request.url, {
      body: text,
      headers: request.headers,
      method: 'POST',
      signal: request.signal,
    }),
    rootFields,
  }
}

/** Counts the root fields of a request that has to be answered by the database. */
export const limitGraphQLRequest = async (
  headers: Headers,
  rootFields: number,
): Promise<Response | null> => {
  try {
    await rootFieldLimiter.consume(getClientKey(headers), rootFields)
    return null
  } catch (error) {
    if (!(error instanceof RateLimiterRes)) {
      throw error
    }
    const retryAfter = Math.max(1, Math.ceil(error.msBeforeNext / 1000))
    return graphQLErrorResponse({
      code: 'RATE_LIMITED',
      headers: { 'Cache-Control': 'no-store', 'Retry-After': String(retryAfter) },
      message: `Too many requests. Please retry in ${retryAfter} seconds.`,
      retryAfter,
      status: 429,
    })
  }
}
