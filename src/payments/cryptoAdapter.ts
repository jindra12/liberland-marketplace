import type { VerifyOrderPaymentResult } from '@/crypto'
import { TEXTAREA_MAX_LENGTH } from '@/fields/constants'
import type { Order } from '@/payload-types'
import { toStringID } from '@/utilities/toStringID'
import uniq from 'lodash/uniq.js'
import { APIError, ValidationError, type GroupField, type PayloadRequest } from 'payload'
import { recordPaymentSettlements } from '@/crypto/settlements/utils'
import { updateAtomically } from '@/utilities/atomicUpdates/utils'
import { CHECKOUT_SETTLEMENT } from './constants'
import { countPaymentLookups } from './quota'

type InitiatePaymentArgs = {
  data: unknown
  req: PayloadRequest
  transactionsSlug: string
}

type ConfirmOrderArgs = {
  cartsSlug?: string
  data: unknown
  ordersSlug?: string
  req: PayloadRequest
  transactionsSlug?: string
  /** The server already holds a verified receipt for this order, so the customer's quota does not apply. */
  verifiedReceipt?: boolean
}

const group: GroupField = {
  name: 'crypto',
  type: 'group',
  admin: {
    condition: (data) => data?.paymentMethod === 'crypto',
  },
  fields: [
    {
      name: 'paymentRef',
      type: 'textarea',
      maxLength: TEXTAREA_MAX_LENGTH,
      label: 'Payment reference (invoice / address)',
      admin: { readOnly: true },
    },
    {
      name: 'txHash',
      type: 'textarea',
      maxLength: TEXTAREA_MAX_LENGTH,
      label: 'Transaction hash',
    },
  ],
}

const buildPaymentRef = (results: VerifyOrderPaymentResult['results']): string =>
  uniq(results.map((result) => `${result.chain}:${result.recipientAddress}`)).join(' | ')

const buildVerificationErrorMessage = (result: VerifyOrderPaymentResult): string => {
  if (result.error) {
    return result.error
  }

  const failedChecks = result.results.filter((entry) => !entry.ok)
  if (failedChecks.length === 0) {
    return 'Unknown payment verification error.'
  }

  return failedChecks
    .map((entry) => {
      const hashFragment = entry.transactionHash ? ` (${entry.transactionHash})` : ''
      return `[${entry.chain}${hashFragment}] ${entry.error ?? 'verification failed'}`
    })
    .join(' | ')
}

const appendTransactionToOrder = ({
  order,
  transactionID,
}: {
  order: Pick<Order, 'transactions'>
  transactionID: string
}): string[] => {
  return uniq([
    ...(order.transactions || []).map(toStringID).filter((id): id is string => Boolean(id)),
    transactionID,
  ])
}

const upsertTransaction = async ({
  amount,
  currency,
  customer,
  customerEmail,
  items,
  orderID,
  paymentRef,
  req,
  status,
  transactionHashReference,
  transactionID,
}: {
  amount: number
  currency: 'USD'
  customer: string
  customerEmail: string
  items: Order['items']
  orderID: string
  paymentRef: string
  req: PayloadRequest
  status: 'failed' | 'succeeded'
  transactionHashReference: string
  transactionID?: string
}) => {
  const data = {
    amount,
    currency,
    customer,
    customerEmail,
    items,
    order: orderID,
    paymentMethod: 'crypto' as const,
    status,
    crypto: {
      paymentRef,
      txHash: transactionHashReference,
    },
  }

  if (transactionID) {
    return req.payload.update({
      collection: 'transactions',
      id: transactionID,
      data,
      req,
    })
  }

  try {
    return await req.payload.create({
      collection: 'transactions',
      data,
      req,
      context: { verifiedCryptoSettlement: true },
    })
  } catch (error) {
    if (
      !(
        error instanceof ValidationError &&
        error.data.errors.some((entry) => entry.path === 'settlementKey')
      )
    ) {
      throw error
    }
    const existing = await req.payload.find({
      collection: 'transactions',
      where: { settlementKey: { equals: `crypto:${orderID}` } },
      limit: 1,
      pagination: false,
      depth: 0,
      overrideAccess: true,
      req,
    })
    if (!existing.docs[0]) {
      throw error
    }
    return req.payload.update({ collection: 'transactions', id: existing.docs[0].id, data, req })
  }
}

const findCryptoTransactions = async (req: PayloadRequest, orderID: string) => {
  const transactions = await req.payload.find({
    collection: 'transactions',
    where: {
      and: [{ order: { equals: orderID } }, { paymentMethod: { equals: 'crypto' } }],
    },
    limit: 2,
    depth: 0,
    overrideAccess: true,
    req,
  })
  return transactions.docs
}

/** A closed order stays closed until an administrator reopens it. */
const assertPayableStatus = (status: Order['status']) => {
  if (status && status !== 'processing') {
    throw new APIError(
      `This order is ${status}. An administrator must set it back to processing before its payment can be confirmed.`,
      409,
    )
  }
}

/** Finishes what an interrupted confirmation left open. Every step skips work that is already done. */
const resumeCompletedOrder = async (
  order: Pick<Order, 'id' | 'paymentProofs'>,
  req: PayloadRequest,
) => {
  const { countOrderPurchases } = await import('@/hooks/updateProductPurchaseCount')
  await countOrderPurchases(order.id, req, 'completed')
  if (order.paymentProofs?.some((proof) => proof.chainId === CHECKOUT_SETTLEMENT.chainId)) {
    const { applyOrderInventory } = await import('@/commerce/inventory/utils')
    await applyOrderInventory(order.id, req)
  }
}

/**
 * Exactly one confirmation moves the order from processing to completed and sends its emails.
 * Returns whether this one did.
 */
const completeOrder = async (orderID: string, transactionID: string, req: PayloadRequest) => {
  const change: { previousStatus?: Order['status'] } = {}
  const completed = await updateAtomically({
    collection: 'orders',
    id: orderID,
    req,
    update: (current): Partial<Order> | null => {
      change.previousStatus = current.status
      const transactions = appendTransactionToOrder({ order: current, transactionID })
      if (current.status === 'completed') {
        return transactions.length === current.transactions?.length ? null : { transactions }
      }
      assertPayableStatus(current.status)
      return {
        status: 'completed',
        transactions,
        purchaseCountStartedAt: current.purchaseCountStartedAt || new Date().toISOString(),
      }
    },
  })
  const { countOrderPurchases } = await import('@/hooks/updateProductPurchaseCount')
  await countOrderPurchases(orderID, req, change.previousStatus)
  if (change.previousStatus === 'completed') {
    return false
  }
  try {
    const { sendOrderCompletedEmails } = await import('@/hooks/sendOrderCompletedNotifications')
    await sendOrderCompletedEmails(completed, req)
  } catch (error) {
    req.payload.logger.error(error, `Order ${orderID} is completed, but its emails were not sent.`)
  }
  return true
}

export const cryptoAdapter = () => ({
  initiatePayment: async (_args: InitiatePaymentArgs) => {
    return {
      message: 'Crypto payment initiated.',
    }
  },

  confirmOrder: async ({ data, req, verifiedReceipt }: ConfirmOrderArgs) => {
    const { verifyTransactionOccurred } = await import('@/crypto')
    const payloadData = data as { orderID: string }

    const order = await req.payload.findByID({
      collection: 'orders',
      id: payloadData.orderID,
      depth: 2,
      overrideAccess: false,
      req,
      select: {
        amount: true,
        currency: true,
        customer: true,
        customerEmail: true,
        items: true,
        paymentProofs: true,
        status: true,
      },
    })

    if (order.status === 'completed') {
      const [settled] = await findCryptoTransactions(req, payloadData.orderID)
      if (settled) {
        await resumeCompletedOrder(order, req)
        return {
          message: 'Crypto order confirmed.',
          orderID: payloadData.orderID,
          transactionID: settled.id,
        }
      }
    } else {
      assertPayableStatus(order.status)
    }

    const customerID = toStringID(order.customer) || toStringID(req.user)

    if (!customerID) {
      throw new APIError('Missing customer id for transaction.', 409)
    }

    const amount = Number(order.amount)
    const currency = 'USD'
    const items = Array.isArray(order.items) ? order.items : []
    const customerEmail = typeof order.customerEmail === 'string' ? order.customerEmail : null

    if (!customerEmail) {
      throw new APIError('Missing customer email for transaction.', 409)
    }

    if (!verifiedReceipt) {
      await countPaymentLookups(order, req)
    }
    const verification = await verifyTransactionOccurred(payloadData.orderID)
    if (!verification.ok) {
      // Missing proofs and nonfinal receipts must remain retryable, not cancel a paid order.
      throw new APIError(buildVerificationErrorMessage(verification), 409)
    }
    // Proofs can be added while verification runs, so everything below uses what it actually checked.
    await recordPaymentSettlements(req, payloadData.orderID, verification.results)

    // The caller-authorized order can contain ACL-filtered relationships. Reconcile
    // against server-owned payment records only after verifying that order's proof.
    const priorTransactions = await findCryptoTransactions(req, payloadData.orderID)
    if (priorTransactions.length > 1) {
      throw new Error(
        'Multiple crypto transactions exist for this order; administrator review is required.',
      )
    }

    const transaction = await upsertTransaction({
      amount,
      currency,
      customer: customerID,
      customerEmail,
      items,
      orderID: payloadData.orderID,
      paymentRef: buildPaymentRef(verification.results),
      req,
      status: 'succeeded',
      transactionHashReference: uniq(
        verification.results.map((result) => result.transactionHash),
      ).join(','),
      transactionID: priorTransactions[0]?.id,
    })

    const completedNow = await completeOrder(payloadData.orderID, transaction.id, req)

    const hasThirdwebReceipt = verification.results.some((result) => result.provider === 'thirdweb')
    // An order that was completed before may have had its stock adjusted by hand. Update Inventory covers it.
    if (completedNow || hasThirdwebReceipt) {
      const { applyOrderInventory } = await import('@/commerce/inventory/utils')
      try {
        await applyOrderInventory(payloadData.orderID, req)
      } catch (error) {
        // The job behind a Thirdweb receipt retries until the stock is deducted, so it needs the error.
        if (hasThirdwebReceipt) {
          throw error
        }
        // The payment was accepted, so the buyer must not see a failure and pay again.
        req.payload.logger.error(
          error,
          `Order ${payloadData.orderID} is paid and completed, but its stock was not deducted. Run Update Inventory on it.`,
        )
      }
    }

    return {
      message: 'Crypto order confirmed.',
      orderID: payloadData.orderID,
      transactionID: transaction.id,
    }
  },
  name: 'crypto',
  group,
})
