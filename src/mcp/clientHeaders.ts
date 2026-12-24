import { AsyncLocalStorage } from 'node:async_hooks'

const clientHeaders = new AsyncLocalStorage<Headers>()

/** Remember the headers an MCP call came with, so per-client limits count each agent on its own. */
export const withMcpClientHeaders = <T>(headers: Headers, run: () => Promise<T>): Promise<T> =>
  clientHeaders.run(headers, run)

export const getMcpClientHeaders = (): Headers | undefined => clientHeaders.getStore()
