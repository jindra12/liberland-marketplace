import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getIntrospectionQuery, parse } from 'graphql'
import { invalidatePublicGraphQLCache } from '@/graphql/publicResponseCache'
import {
  GRAPHQL_MAX_DEPTH,
  GRAPHQL_MAX_REQUEST_BYTES,
  GRAPHQL_MAX_ROOT_FIELDS,
  GRAPHQL_MAX_TOKENS,
  GRAPHQL_ROOT_FIELDS_PER_MINUTE,
} from '@/graphql/requestLimits/constants'
import { measureQuery } from '@/graphql/requestLimits/utils'
import { POST } from '@/app/(payload)/api/graphql/route'

const { answer } = vi.hoisted(() => ({ answer: vi.fn<(request: Request) => Promise<Response>>() }))
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('@payloadcms/next/routes', () => ({ GRAPHQL_POST: () => answer }))

const send = (body: string, client = '192.0.2.1') =>
  POST(
    new Request('https://backend.example/api/graphql', {
      method: 'POST',
      headers: {
        authorization: 'Bearer fixture',
        'content-type': 'application/json',
        'x-real-ip': client,
      },
      body,
    }),
  )
const sendQuery = (query: string, client?: string) => send(JSON.stringify({ query }), client)

const nest = (levels: number): string =>
  levels === 1 ? '{ id }' : `{ company ${nest(levels - 1)} }`
const roots = (count: number): string =>
  `{ ${Array.from({ length: count }, (_, index) => `a${index}: Product(id: "${index}") { id }`).join(' ')} }`

describe('GraphQL request limits', () => {
  beforeEach(() => {
    vi.stubEnv('VERCEL', '0')
    answer.mockReset().mockImplementation(async () => Response.json({ data: {} }))
  })
  afterEach(() => {
    invalidatePublicGraphQLCache()
    vi.unstubAllEnvs()
  })

  it('passes ordinary queries, introspection and long variables on unchanged', async () => {
    const bodies = [
      { query: `query Deep ${nest(GRAPHQL_MAX_DEPTH)}` },
      { query: roots(GRAPHQL_MAX_ROOT_FIELDS) },
      { query: getIntrospectionQuery({ inputValueDeprecation: true, schemaDescription: true }) },
      { query: 'mutation Save($text: String) { updatePost(id: "1", data: { content: $text }) { id } }', variables: { text: 'x'.repeat(1024 * 1024) } },
      { query: 'query {' },
    ].map((body) => JSON.stringify(body))
    const responses = await Promise.all(bodies.map((body) => send(body)))
    expect(responses.map((response) => response.status)).toEqual(bodies.map(() => 200))
    const received = await Promise.all(answer.mock.calls.map(([request]) => request.text()))
    expect(received.sort()).toEqual([...bodies].sort())
    expect(answer.mock.calls[0][0].headers.get('authorization')).toBe('Bearer fixture')
  })

  it.each([
    { name: 'levels', query: nest(GRAPHQL_MAX_DEPTH + 1), hint: 'second query' },
    { name: 'root fields', query: roots(GRAPHQL_MAX_ROOT_FIELDS + 1), hint: 'several requests' },
    { name: 'tokens', query: `{ ${'id '.repeat(GRAPHQL_MAX_TOKENS)} }`, hint: 'variables' },
  ])('explains the limit to a query with too many $name', async ({ query, hint }) => {
    const response = await sendQuery(query)
    expect(response.status).toBe(400)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(await response.json()).toMatchObject({
      errors: [{ message: expect.stringContaining(hint), extensions: { code: 'QUERY_TOO_LARGE' } }],
    })
    expect(answer).not.toHaveBeenCalled()
  })

  it('measures fragments as if they were written out', () => {
    const doubled = Array.from({ length: 40 }, (_, index) =>
      index === 39
        ? `fragment F${index} on Query { __typename }`
        : `fragment F${index} on Query { ...F${index + 1} ... on Query { ...F${index + 1} } }`,
    ).join('\n')
    expect(measureQuery(parse(`query { ...F0 }\n${doubled}`)).rootFields).toBe(2 ** 39)
    expect(measureQuery(parse('query { ...A } fragment A on Query { ...A id }')).rootFields).toBe(1)
  })

  it('refuses a body that is too large', async () => {
    const response = await send(JSON.stringify({ query: '{ id }', variables: { text: 'x'.repeat(GRAPHQL_MAX_REQUEST_BYTES) } }))
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ errors: [{ extensions: { code: 'REQUEST_TOO_LARGE' } }] })
    expect(answer).not.toHaveBeenCalled()
  })

  it('counts root fields per client and asks a busy client to retry later', async () => {
    const query = roots(GRAPHQL_MAX_ROOT_FIELDS)
    const allowed = GRAPHQL_ROOT_FIELDS_PER_MINUTE / GRAPHQL_MAX_ROOT_FIELDS
    const responses = await Promise.all(
      Array.from({ length: allowed }, () => sendQuery(query, '192.0.2.2')),
    )
    expect(responses.every((response) => response.status === 200)).toBe(true)
    const refused = await sendQuery(query, '192.0.2.2')
    expect(refused.status).toBe(429)
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(await refused.json()).toMatchObject({
      errors: [{ extensions: { code: 'RATE_LIMITED', retryAfter: expect.any(Number) } }],
    })
    expect((await sendQuery(query, '192.0.2.3')).status).toBe(200)
  })

  it('does not count answers from the public cache', async () => {
    const read = () =>
      POST(
        new Request('https://backend.example/api/graphql', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-real-ip': '192.0.2.4' },
          body: JSON.stringify({ query: 'query List { Jobs { docs { id } } }' }),
        }),
      )
    await read()
    const responses = await Promise.all(
      Array.from({ length: GRAPHQL_ROOT_FIELDS_PER_MINUTE + 1 }, () => read()),
    )
    expect(responses.every((response) => response.status === 200)).toBe(true)
    expect(answer).toHaveBeenCalledTimes(1)
  })
})
