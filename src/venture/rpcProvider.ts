import { StaticJsonRpcProvider } from '@ethersproject/providers'
import { getStreamAsBuffer } from 'get-stream'
import { INDEX_MAX_LOG_BYTES, INDEX_RPC_TIMEOUT_MS } from './constants'

/** Reads event logs up to INDEX_MAX_LOG_BYTES and throws get-stream's MaxBufferError beyond that. */
export class VentureRpcProvider extends StaticJsonRpcProvider {
  async send(
    method: string,
    params: Parameters<StaticJsonRpcProvider['send']>[1],
  ): ReturnType<StaticJsonRpcProvider['send']> {
    if (method !== 'eth_getLogs') {
      return super.send(method, params)
    }
    const response = await fetch(this.connection.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(INDEX_RPC_TIMEOUT_MS),
    })
    if (!response.ok || !response.body) {
      throw new Error(`The network answered an event query with status ${response.status}.`)
    }
    const body = await getStreamAsBuffer(response.body, { maxBuffer: INDEX_MAX_LOG_BYTES })
    const answer = JSON.parse(body.toString('utf8'))
    if (!Array.isArray(answer.result)) {
      throw new Error(`The network refused an event query: ${answer.error?.message}`)
    }
    return answer.result
  }
}
