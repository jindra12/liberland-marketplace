import uniq from 'lodash/uniq.js'
import type { PayloadRequest } from 'payload'
import { PAYMENT_LOOKUPS_PER_ATTEMPT, PAYMENT_LOOKUPS_PER_HOUR } from '@/crypto/constants'
import type { Order } from '@/payload-types'
import { createActionQuota } from '@/security/quota/utils'
import { toStringID } from '@/utilities/toStringID'

const countLookups = createActionQuota({
  action: 'payment-verification',
  points: PAYMENT_LOOKUPS_PER_HOUR,
  durationSeconds: 60 * 60,
})

/** Verifying an order costs up to one provider lookup for each product that has a proof. */
export const countPaymentLookups = (
  order: Pick<Order, 'paymentProofs'>,
  req: Pick<PayloadRequest, 'headers' | 'user'>,
) => {
  const products = uniq(order.paymentProofs?.map((proof) => toStringID(proof.product))).length
  return countLookups(req, Math.min(Math.max(products, 1), PAYMENT_LOOKUPS_PER_ATTEMPT))
}
