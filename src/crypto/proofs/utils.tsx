import countBy from 'lodash/countBy.js'
import { APIError, type PayloadRequest } from 'payload'
import { Types } from 'mongoose'
import { z } from 'zod'
import type { Order } from '@/payload-types'
import type { PaymentProofRow } from '@/fields/orderFields'
import { TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'
import { toStringID } from '@/utilities/toStringID'
import { PAYMENT_PROOFS_PER_PRODUCT } from '../constants'
import { normalizeTransactionHash, parseTransactionHash } from '../utils'
import { resolveProductIDsForItems } from '../recipient'

const proofKey = (row: PaymentProofRow) =>
  `${toStringID(row.product)}:${row.chain}:${row.chain && row.transactionHash ? normalizeTransactionHash(row.chain, row.transactionHash) : ''}`

/** Runs before the rows are read one by one. A client may send the stored rows back with new ones. */
export const assertPaymentProofCount = (
  order: Pick<Order, 'items' | 'paymentProofs' | 'paymentTargets'>,
  count: number,
) => {
  const products = order.paymentTargets?.length || order.items?.length || 0
  const limit = Math.max(order.paymentProofs?.length || 0, products * PAYMENT_PROOFS_PER_PRODUCT)
  if (count > limit) {
    throw new APIError(
      `This order accepts at most ${limit} payment proofs. Send one proof for each transfer that paid for it.`,
      400,
    )
  }
}

export const mergeCustomerPaymentProofs = async (
  order: Order,
  incoming: PaymentProofRow[],
  req: PayloadRequest,
) => {
  const existing = order.paymentProofs || []
  const products = new Set(
    order.paymentTargets?.length
      ? order.paymentTargets.map((target) => target.productID)
      : await resolveProductIDsForItems({ items: order.items, payload: req.payload, req }),
  )
  const keys = new Set(existing.map(proofKey))
  const additions = incoming.reduce<NonNullable<Order['paymentProofs']>>((rows, row) => {
    const product = toStringID(row.product)
    if (!product || !products.has(product)) {
      throw new APIError('A payment proof must refer to a product in this order.', 400)
    }
    const chain = z.enum(['ethereum', 'solana', 'tron']).parse(row.chain)
    const submittedHash = z.string().min(1).max(TEXT_INPUT_MAX_LENGTH).parse(row.transactionHash)
    const key = proofKey({ product, chain, transactionHash: submittedHash })
    // Clients send the stored rows back with the new ones, so known rows are skipped before validation.
    if (keys.has(key)) {
      return rows
    }
    const transactionHash = parseTransactionHash(chain, submittedHash)
    keys.add(key)
    rows.push({
      id: new Types.ObjectId().toHexString(),
      product,
      chain,
      transactionHash,
      fulfilled: false,
      rejected: false,
    })
    return rows
  }, [])
  if (additions.length && order.status !== 'processing') {
    throw new APIError('Only processing orders can accept new payment proofs.', 409)
  }
  const proofsPerProduct = countBy([...existing, ...additions], (row) => toStringID(row.product))
  if (additions.some((row) => proofsPerProduct[String(row.product)] > PAYMENT_PROOFS_PER_PRODUCT)) {
    throw new APIError(
      `Each product accepts at most ${PAYMENT_PROOFS_PER_PRODUCT} payment proofs. Send only the proof of the transfer that paid for it.`,
      400,
    )
  }
  return additions.length ? [...existing, ...additions] : null
}
