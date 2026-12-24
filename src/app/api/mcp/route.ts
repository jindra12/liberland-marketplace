import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { createBackendMcpServer } from '@/mcp/server'
import { limitBackendRequest } from '@/security/utils'
import { MCP_MAX_REQUEST_BYTES } from '@/security/constants'
import { answerBeforeDeadline, refuseMcpMethod } from './utils'

export const dynamic = 'force-dynamic'

export const POST = async (request: Request): Promise<Response> => {
  const limited = await limitBackendRequest(request)
  if (limited) {
    return limited
  }
  const authorization = request.headers.get('authorization') ?? undefined

  const server = createBackendMcpServer(authorization)
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: MCP_MAX_REQUEST_BYTES })
  await server.connect(transport)
  try {
    return await answerBeforeDeadline(request.signal, transport.handleRequest(request))
  } finally {
    await server.close()
  }
}

export const GET = refuseMcpMethod
export const DELETE = refuseMcpMethod
