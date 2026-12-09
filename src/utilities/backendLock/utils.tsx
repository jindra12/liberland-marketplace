import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Payload } from 'payload'
import { lock, type LockOptions } from 'proper-lockfile'
import { BACKEND_LOCK_STALE_MS } from './constants'

/** Serializes workers sharing this backend host; renews live locks and recovers stale ones. */
export const acquireBackendLock = async (
  payload: Payload,
  resource: string,
  retries: LockOptions['retries'] = 0,
) => {
  const connection = payload.db.connection
  const key = createHash('sha256')
    .update(JSON.stringify([connection.host, connection.port, connection.name, resource]))
    .digest('hex')
  return lock(path.join(tmpdir(), `marketplace-${key}`), {
    realpath: false,
    stale: BACKEND_LOCK_STALE_MS,
    retries,
  })
}
