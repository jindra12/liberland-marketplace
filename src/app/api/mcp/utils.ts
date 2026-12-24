import { setTimeout as wait } from 'node:timers/promises'
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js'
import { MCP_ANSWER_DEADLINE_MS } from './constants'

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
