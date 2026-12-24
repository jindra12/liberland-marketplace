import type { CollectionBeforeOperationHook } from 'payload'

import { createActionQuota } from '@/security/quota/utils'

/** A marketplace is submitted once, so this leaves room for corrections and for several people behind one address. */
const consumeRequest = createActionQuota({
  action: 'syndication-request',
  points: 20,
  durationSeconds: 60 * 60,
})

export const limitSyndicationRequests: CollectionBeforeOperationHook = async ({
  operation,
  overrideAccess,
  req,
}) => {
  if (operation === 'create' && !overrideAccess) {
    await consumeRequest(req)
  }
}
