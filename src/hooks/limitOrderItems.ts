import type { CollectionBeforeOperationHook } from 'payload'

import { assertOrderItemLimits } from '@/commerce/utils'

/** Check the size of the submitted items before Payload walks their fields or looks anything up. */
export const limitOrderItems: CollectionBeforeOperationHook<'carts' | 'orders'> = ({
  args,
  operation,
}) => {
  const items = operation === 'create' || operation === 'update' ? args.data?.items : undefined
  if (Array.isArray(items)) {
    assertOrderItemLimits(items)
  }
}
