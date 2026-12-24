import { mock, mockDeep } from 'vitest-mock-extended'
import {
  ValidationError,
  type PaginatedDocs,
  type PayloadRequest,
  type SanitizedCollectionConfig,
  type TypeWithVersion,
  type UpdateOneArgs,
} from 'payload'
import type { Order, PaymentSettlement, Transaction } from '@/payload-types'

export const recipientAddress = `0x${'11'.repeat(20)}`
export const transactionHash = `0x${'ab'.repeat(32)}`

const toPage = <T>(docs: T[]): PaginatedDocs<T> => ({
  docs,
  totalDocs: docs.length,
  totalPages: 1,
  page: 1,
  hasNextPage: false,
  hasPrevPage: false,
  limit: docs.length,
  pagingCounter: 1,
})

const uniqueFieldError = (path: string) =>
  new ValidationError({ errors: [{ message: 'Value must be unique', path }] })

/** One stored order behind the real conditional writes. Only the database calls are simulated. */
export const createPaymentFixture = (values: Partial<Order> = {}) => {
  const order: Order = {
    id: 'order',
    amount: 1000,
    createdAt: '2026-01-01T00:00:00.000Z',
    customer: 'buyer',
    customerEmail: 'buyer@example.test',
    items: [{ product: 'product', quantity: 1 }],
    paymentProofs: [{ product: 'product', chain: 'ethereum', transactionHash }],
    status: 'processing',
    transactions: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...values,
  }
  const claims: PaymentSettlement[] = []
  const transactions: Transaction[] = []
  const req = mockDeep<PayloadRequest>()
  req.payload.collections.orders.config = mockDeep<SanitizedCollectionConfig>({
    slug: 'orders',
    versions: { drafts: false, maxPerDoc: 0 },
  })
  req.payload.db.findVersions.mockResolvedValue(
    mock<PaginatedDocs<TypeWithVersion<Order>>>({ docs: [] }),
  )
  Object.assign(req.payload.db, {
    findOne: async () => ({ ...order }),
    updateOne: async (args: UpdateOneArgs) => {
      const conditions = JSON.stringify(args.where)
      const matches = [
        { status: order.status },
        { operationalUpdatedAt: order.operationalUpdatedAt },
      ]
        .flatMap((field) => Object.entries(field))
        .every(
          ([name, value]) =>
            !conditions.includes(`"${name}"`) ||
            !value ||
            conditions.includes(JSON.stringify({ [name]: { equals: value } })),
        )
      return matches ? { ...Object.assign(order, args.data) } : null
    },
  })
  req.payload.findByID.mockImplementation(async () => ({ ...order }))
  req.payload.find.mockImplementation(async (options) =>
    options.collection === 'transactions'
      ? toPage(transactions)
      : toPage(claims.filter((claim) => JSON.stringify(options.where).includes(claim.key))),
  )
  req.payload.update.mockImplementation(async () => transactions[0])
  req.payload.create.mockImplementation(async (options) => {
    if (options.collection === 'transactions') {
      if (transactions.length) {
        throw uniqueFieldError('settlementKey')
      }
      const transaction = Object.assign(mock<Transaction>(), options.data, { id: 'transaction' })
      transactions.push(transaction)
      return transaction
    }
    const claim = Object.assign(mock<PaymentSettlement>(), options.data)
    if (claims.some((stored) => stored.key === claim.key)) {
      throw uniqueFieldError('key')
    }
    claims.push(claim)
    return claim
  })
  return { claims, order, req, transactions }
}
