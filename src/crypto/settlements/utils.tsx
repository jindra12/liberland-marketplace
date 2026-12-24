import { APIError, ValidationError, type PayloadRequest } from 'payload'
import type { Order } from '@/payload-types'
import { toStringID } from '@/utilities/toStringID'
import { normalizeTransactionHash } from '../utils'
import { CHECKOUT_SETTLEMENT } from '@/payments/constants'

/** TRON claims recorded before hashes had one spelling can carry a 0x prefix. */
const getClaimKeys = (key: string): string[] =>
  key.startsWith('tron:') ? [key, key.replace('tron:', 'tron:0x')] : [key]

/** Invoke only after on-chain verification. Claims survive interruption for same-order retry. */
export const recordPaymentSettlements = async (
  req: PayloadRequest,
  orderID: string,
  proofs: NonNullable<Order['paymentProofs']>,
  thirdwebHashes: string[] = [],
) => {
  const keys = Array.from(
    new Set(
      proofs.map((proof) => {
        const hash = normalizeTransactionHash(proof.chain, proof.transactionHash)
        return `${thirdwebHashes.includes(hash) ? `thirdweb:${CHECKOUT_SETTLEMENT.chainId}` : proof.chain}:${hash}`
      }),
    ),
  )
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
