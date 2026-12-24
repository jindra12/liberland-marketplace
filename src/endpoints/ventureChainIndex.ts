import getStream, { MaxBufferError } from 'get-stream'
import { APIError, type Endpoint } from 'payload'
import { getVentureIndex } from '@/venture/marketService'
import { z } from 'zod'
import {
  PUBLIC_TEST_RPC_CALLS_PER_MINUTE,
  PUBLIC_TEST_RPC_MAX_RESPONSE_BYTES,
  PUBLIC_TEST_RPC_METHODS,
} from '@/venture/constants'
import { createActionQuota } from '@/security/quota/utils'
import { limitBackendRequest } from '@/security/utils'

const publicRpcCall = z
  .object({
    jsonrpc: z.literal('2.0'),
    id: z.union([z.string().max(100), z.number().int(), z.null()]).optional(),
    method: z.enum(PUBLIC_TEST_RPC_METHODS),
    params: z.array(z.json()).max(20).optional(),
  })
  .strict()
const publicRpcRequest = z.union([publicRpcCall, z.array(publicRpcCall).min(1).max(20)])
const consumeTestRpcQuota = createActionQuota({
  action: 'venture-test-rpc',
  durationSeconds: 60,
  points: PUBLIC_TEST_RPC_CALLS_PER_MINUTE,
})

// Disposable public test RPC, with a fixed target that cannot proxy other services.
export const ventureTestRpcEndpoint: Endpoint = {
  path: '/venture-test-rpc',
  method: 'post',
  handler: async (req) => {
    try {
      const body = publicRpcRequest.safeParse(await req.json!())
      if (!body.success) {
        return Response.json({ error: 'Unsupported public test RPC request.' }, { status: 400 })
      }
      await consumeTestRpcQuota(req, Array.isArray(body.data) ? body.data.length : 1)
      const result = await fetch('http://127.0.0.1:8545', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body.data),
        signal: AbortSignal.timeout(15_000),
      })
      const answer = result.body
        ? await getStream(result.body, { maxBuffer: PUBLIC_TEST_RPC_MAX_RESPONSE_BYTES })
        : null
      return new Response(answer, {
        status: result.status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    } catch (error) {
      if (error instanceof APIError) {
        throw error
      }
      if (error instanceof MaxBufferError) {
        return Response.json(
          {
            error: `The answer is larger than ${PUBLIC_TEST_RPC_MAX_RESPONSE_BYTES} bytes. Send fewer calls at once or ask for a smaller block range.`,
          },
          { status: 400 },
        )
      }
      console.error(error)
      return Response.json({ error: 'The hosted test fork is not running.' }, { status: 503 })
    }
  },
}

export const ventureChainIndexEndpoint: Endpoint = {
  path: '/:id/contract-index',
  method: 'get',
  handler: async (req) => {
    try {
      const limited = await limitBackendRequest(req, 'ventures')
      if (limited) {
        return limited
      }
      const id = String(req.routeParams?.id || '')
      const deploymentID = req.query.deploymentId
      const snapshot = await getVentureIndex(req, id, String(deploymentID))
      return Response.json(snapshot, { headers: { 'Cache-Control': 'no-store' } })
    } catch (error) {
      console.error(error)
      // Other errors carry the blockchain provider's own details, which stay in the server log.
      return error instanceof APIError
        ? Response.json({ error: error.message }, { status: error.status })
        : Response.json({ error: 'Venture indexing failed. Please retry later.' }, { status: 400 })
    }
  },
}
