import type { CollectionBeforeOperationHook } from 'payload'

import { UNIDENTIFIED_CLIENT_KEY } from '@/security/constants'
import { createActionQuota } from '@/security/quota/utils'
import type { ActionQuota } from '@/security/quota/types'
import { getClientKey } from '@/security/utils'

/**
 * Limit how many documents one caller can create. The proxy gives every outside request a client address, so
 * a request with neither account nor address comes from this server and isn't counted with all the others.
 */
export const limitDocumentCreation = (
  quota: ActionQuota,
): CollectionBeforeOperationHook<'carts' | 'orders'> => {
  const consume = createActionQuota(quota)

  return async ({ operation, req }) => {
    if (operation !== 'create') {
      return
    }
    if (req.user || getClientKey(req.headers) !== UNIDENTIFIED_CLIENT_KEY) {
      await consume(req)
    }
  }
}
