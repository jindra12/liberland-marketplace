import config from '@payload-config'
import { APIError, createPayloadRequest } from 'payload'
import { RateLimiterRes } from 'rate-limiter-flexible'

import { RAG_QUERY_MAX_LENGTH, RAG_UNAVAILABLE_MESSAGE } from '@/ai/rag/constants'
import { searchRag } from '@/ai/rag/service'
import type { RagSearchRequest } from '@/ai/rag/types'
import { limitBackendRequest, rateLimitResponse } from '@/security/utils'

const parseRequest = async (request: Request): Promise<RagSearchRequest> => {
  const body: RagSearchRequest | null =
    request.method === 'GET'
      ? (() => {
          const params = new URL(request.url).searchParams

          return {
            query: params.get('query') ?? params.get('q') ?? '',
            limit: Number(params.get('limit') ?? '') || undefined,
          }
        })()
      : await request.json().catch(() => null)

  if (typeof body?.query !== 'string' || body.query.length > RAG_QUERY_MAX_LENGTH) {
    throw new APIError(
      `Query must be a string of at most ${RAG_QUERY_MAX_LENGTH} characters.`,
      400,
      undefined,
      true,
    )
  }

  return body
}

const handleSearch = async (request: Request): Promise<Response> => {
  const limited = await limitBackendRequest(request, 'ai-search')
  if (limited) {
    return limited
  }
  try {
    const req = await createPayloadRequest({
      canSetHeaders: false,
      config,
      request,
    })
    const result = await searchRag(req, await parseRequest(request))

    return Response.json(result)
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      return rateLimitResponse(error)
    }
    if (error instanceof APIError && error.status < 500) {
      return Response.json({ error: error.message }, { status: error.status })
    }
    console.error('AI search failed', error)
    return Response.json(
      { error: RAG_UNAVAILABLE_MESSAGE },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

export const GET = handleSearch
export const POST = handleSearch
