import { APIError, ValidationError, type PayloadRequest } from 'payload'
import { toStringID } from '@/utilities/toStringID'
import type { VerifyTransactionResult } from '../types'
import { normalizeTransactionHash } from '../utils'
import { CHECKOUT_SETTLEMENT } from '@/payments/constants'

type SettledPayment = Pick<VerifyTransactionResult, 'chain' | 'provider' | 'transactionHash'>

const getSettlementKey = (payment: SettledPayment): string => {
  if (!payment.transactionHash) {
    throw new APIError('The verified payment has no transaction hash to settle.', 409)
  }
  const network =
    payment.provider === 'thirdweb' ? `thirdweb:${CHECKOUT_SETTLEMENT.chainId}` : payment.chain
  return `${network}:${normalizeTransactionHash(payment.chain, payment.transactionHash)}`
}

/** TRON claims recorded before hashes had one spelling can carry a 0x prefix. */
const getClaimKeys = (key: string): string[] =>
  key.startsWith('tron:') ? [key, key.replace('tron:', 'tron:0x')] : [key]

/**
 * Claims the transfers that verification accepted, never a list read at another moment.
 * Claims survive interruption for same-order retry.
 */
export const recordPaymentSettlements = async (
  req: PayloadRequest,
  orderID: string,
  payments: SettledPayment[],
) => {
  const keys = Array.from(new Set(payments.map(getSettlementKey)))
  if (!keys.length) {
    throw new APIError('No verified payment was found for this order. Retry the confirmation.', 409)
  }
  await keys.reduce(async (previous, key) => {
    await previous
    const existing = await req.payload.find({
      collection: 'payment-settlements',
      where: { key: { in: getClaimKeys(key) } },
      limit: 2,
      pagination: false,
      depth: 0,
      overrideAccess: true,
      req,
    })
    if (existing.docs.length) {
      if (existing.docs.some((claim) => toStringID(claim.order) !== orderID)) {
        throw new APIError('This payment has already settled another order.', 409)
      }
      return
    }
    try {
      await req.payload.create({
        collection: 'payment-settlements',
        data: { key, order: orderID },
        overrideAccess: true,
        req,
      })
    } catch (error) {
      if (
        error instanceof ValidationError &&
        error.data.errors.some((entry) => entry.path === 'key')
      ) {
        const claimed = await req.payload.find({
          collection: 'payment-settlements',
          where: { key: { equals: key } },
          limit: 1,
          pagination: false,
          depth: 0,
          overrideAccess: true,
          req,
        })
        if (claimed.docs[0] && toStringID(claimed.docs[0].order) === orderID) {
          return
        }
        throw new APIError(
          'This payment was settled by a concurrent request. Reload the order before retrying.',
          409,
        )
      }
      throw error
    }
  }, Promise.resolve())
}
