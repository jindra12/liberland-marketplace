import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { withMcpClientHeaders } from '@/mcp/clientHeaders'
import { createBackendMcpServer } from '@/mcp/server'
import { limitBackendRequest } from '@/security/utils'
import { MCP_MAX_BATCH_MESSAGES } from '@/security/constants'
import { answerBeforeDeadline, readMcpBody, refuseMcpMethod } from './utils'

export const dynamic = 'force-dynamic'

export const POST = async (request: Request): Promise<Response> => {
  const limited = await limitBackendRequest(request, 'mcp')
  if (limited) {
    return limited
  }
  const message = await readMcpBody(request)
  if (message.refusal) {
    return message.refusal
  }
  // Each message of a batch counts as one request. The first one was counted above.
  const batched = Array.isArray(message.body)
    ? Math.min(message.body.length, MCP_MAX_BATCH_MESSAGES) - 1
    : 0
  const batchLimited = batched > 0 ? await limitBackendRequest(request, 'mcp', batched) : null
  if (batchLimited) {
    return batchLimited
  }
  const authorization = request.headers.get('authorization') ?? undefined

  const server = createBackendMcpServer(authorization)
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  await server.connect(transport)
  try {
    return await answerBeforeDeadline(
      request.signal,
      withMcpClientHeaders(request.headers, () =>
        transport.handleRequest(request, { parsedBody: message.body }),
      ),
    )
  } finally {
    await server.close()
  }
}

export const GET = refuseMcpMethod
export const DELETE = refuseMcpMethod
