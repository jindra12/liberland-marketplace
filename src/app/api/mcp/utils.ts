import { setTimeout as wait } from 'node:timers/promises'
import { ErrorCode, isJSONRPCNotification } from '@modelcontextprotocol/sdk/types.js'
import type { JsonValue } from 'payload'
import { MCP_MAX_REQUEST_BYTES } from '@/security/constants'
import { readBoundedText } from '@/security/requestBody/utils'
import { MCP_ANSWER_DEADLINE_MS } from './constants'

type McpBody = { body: JsonValue; refusal?: undefined } | { refusal: Response }

export const mcpErrorResponse = (error: {
  code: number
  headers?: Record<string, string>
  message: string
  status: number
}): Response =>
  Response.json(
    { jsonrpc: '2.0', error: { code: error.code, message: error.message }, id: null },
    { status: error.status, headers: error.headers },
  )

/** MCP clients read a 405 answer to GET as "this server sends no events on its own" and carry on with POST. */
export const refuseMcpMethod = (): Response =>
  mcpErrorResponse({
    code: ErrorCode.ConnectionClosed,
    headers: { Allow: 'POST' },
    message:
      'Method not allowed. This MCP server keeps no sessions and opens no event streams. Send every JSON-RPC message with POST.',
    status: 405,
  })

/** A batch cannot cancel its own calls: the cancelled call would never answer, and the batch waits for every answer. */
const withoutCancellations = (body: JsonValue): JsonValue =>
  Array.isArray(body)
    ? body.filter(
        (message) =>
          !isJSONRPCNotification(message) || message.method !== 'notifications/cancelled',
      )
    : body

/** Reads the JSON-RPC message or batch in a request, or gives the response that explains why it cannot be read. */
export const readMcpBody = async (request: Request): Promise<McpBody> => {
  const text = await readBoundedText(request, MCP_MAX_REQUEST_BYTES)
  if (text === null) {
    return {
      refusal: mcpErrorResponse({
        code: ErrorCode.ConnectionClosed,
        message: `Payload Too Large: Request body must not exceed ${MCP_MAX_REQUEST_BYTES} bytes`,
        status: 413,
      }),
    }
  }
  try {
    return { body: withoutCancellations(JSON.parse(text)) }
  } catch {
    return {
      refusal: mcpErrorResponse({
        code: ErrorCode.ParseError,
        message: 'Parse error: Invalid JSON',
        status: 400,
      }),
    }
  }
}

/** Gives up on an answer at the deadline, or as soon as the caller disconnects. */
export const answerBeforeDeadline = async (
  signal: AbortSignal,
  answer: Promise<Response>,
): Promise<Response> => {
  const answered = new AbortController()
  const deadline = wait(MCP_ANSWER_DEADLINE_MS, null, {
    signal: AbortSignal.any([signal, answered.signal]),
  }).catch(() => null)
  const response = await Promise.race([answer, deadline])
  answered.abort()
  return (
    response ??
    mcpErrorResponse({
      code: ErrorCode.RequestTimeout,
      message:
        'The call took too long to answer and may still finish. Check its result before you send it again.',
      status: 504,
    })
  )
}
