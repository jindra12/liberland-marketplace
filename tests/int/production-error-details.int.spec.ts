import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SanitizedConfig } from 'payload'

type ErrorBody = {
  errors?: Array<{ message?: string; extensions?: Record<string, unknown> }>
  stack?: string
}

const missingId = '000000000000000000000000'
// Payload boots and connects to the database on the first request.
const bootTimeout = 120_000

let graphqlPost: (request: Request) => Promise<Response>
let config: SanitizedConfig

// Production runs with PAYLOAD_DEBUG=true, which makes Payload add server stack traces to error responses.
describe('API error stacks in production', () => {
  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('PAYLOAD_DEBUG', 'true')
    graphqlPost = (await import('@/app/(payload)/api/graphql/route')).POST
    config = await (await import('@payload-config')).default
  }, bootTimeout)

  afterAll(() => {
    vi.unstubAllEnvs()
  })

  it(
    'reports a missing GraphQL record as 404 without a stack trace',
    async () => {
      const response = await graphqlPost(
        new Request('http://localhost:3001/api/graphql', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query: `{ Product(id: "${missingId}") { id } }` }),
        }),
      )
      const body = (await response.json()) as ErrorBody

      expect(body.errors?.[0]?.message).toBe('Not Found')
      expect(body.errors?.[0]?.extensions?.statusCode).toBe(404)
      expect(body.errors?.[0]?.extensions).not.toHaveProperty('stack')
    },
    bootTimeout,
  )

  it(
    'reports a missing REST record as 404 without a stack trace',
    async () => {
      const { REST_GET } = await import('@payloadcms/next/routes')
      const response = await REST_GET(config)(
        new Request(`http://localhost:3001/api/products/${missingId}`),
        {
          params: Promise.resolve({ slug: ['products', missingId] }),
        },
      )
      const body = (await response.json()) as ErrorBody

      expect(response.status).toBe(404)
      expect(body.errors?.[0]?.message).toBe('Not Found')
      expect(body).not.toHaveProperty('stack')
    },
    bootTimeout,
  )
})
