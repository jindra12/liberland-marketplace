import * as graphQL from 'graphql'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockDeep } from 'vitest-mock-extended'
import { APIError, type PayloadRequest } from 'payload'

import { RAG_UNAVAILABLE_MESSAGE } from '@/ai/rag/constants'
import { semanticSearchGraphQLQueries } from '@/ai/rag/graphql'
import { GET, POST } from '@/app/api/ai/search/route'

const searchRag = vi.hoisted(() => vi.fn())
vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('@/ai/rag/service', () => ({ searchRag }))
vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('payload')>()),
  createPayloadRequest: vi.fn(async () => ({ headers: new Headers() })),
}))

const internalMessage = 'connect ECONNREFUSED 10.0.0.12:27017'
const url = 'https://backend.example/api/ai/search'

describe('AI search errors', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('answers an internal failure with a fixed message and logs the cause', async () => {
    const cause = new Error(internalMessage)
    searchRag.mockRejectedValue(cause)
    const response = await GET(new Request(`${url}?q=jobs`))

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: RAG_UNAVAILABLE_MESSAGE })
    expect(console.error).toHaveBeenCalledWith(expect.any(String), cause)
  })

  it('still says what is wrong with an invalid request', async () => {
    searchRag.mockRejectedValue(new APIError('A search query is required.', 400))
    const empty = await GET(new Request(url))
    expect(empty.status).toBe(400)
    expect(await empty.json()).toEqual({ error: 'A search query is required.' })

    const malformed = await POST(new Request(url, { method: 'POST', body: 'not json' }))
    expect(malformed.status).toBe(400)
    expect((await malformed.json()).error).toContain('at most 600 characters')
  })

  it('answers the GraphQL search the same way', async () => {
    searchRag.mockRejectedValue(new Error(internalMessage))
    const req = mockDeep<PayloadRequest>()
    Object.assign(req, { headers: new Headers() })
    const queries = semanticSearchGraphQLQueries(graphQL, mockDeep())
    const { semanticSearch } = queries as graphQL.GraphQLFieldConfigMap<null, { req: PayloadRequest }>

    await expect(
      semanticSearch.resolve?.(null, { query: 'jobs' }, { req }, mockDeep()),
    ).rejects.toMatchObject({ message: RAG_UNAVAILABLE_MESSAGE, status: 503 })
    expect(req.payload.logger.error).toHaveBeenCalledOnce()
  })
})
