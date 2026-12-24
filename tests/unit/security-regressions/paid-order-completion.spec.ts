import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import { APIError, type CollectionAfterChangeHook, type PayloadRequest } from 'payload'

import { MAX_COUNTED_UNITS_PER_ORDER } from '@/commerce/constants'
import { autoConfirmOrderOnPaymentProofAdd } from '@/hooks/autoConfirmOrderOnPaymentProofAdd'
import {
  applyOrderPurchaseCounts,
  updateProductPurchaseCountAfterOrderValidation,
} from '@/hooks/updateProductPurchaseCount'
import type { Order, Product } from '@/payload-types'

const { confirmOrder, records } = vi.hoisted(() => ({
  confirmOrder: vi.fn(),
  records: new Map<string, { id: string }>(),
}))
vi.mock('@/payments/cryptoAdapter', () => ({ cryptoAdapter: () => ({ confirmOrder }) }))
vi.mock('@/utilities/atomicUpdates/utils', () => ({
  updateAtomically: async (args: {
    collection: string
    id: string
    update: (doc: object) => object | null
  }) => {
    const key = `${args.collection}:${args.id}`
    const current = records.get(key)
    if (!current) {
      throw new APIError('The requested record no longer exists.', 404)
    }
    const next = { ...current, ...args.update(current) }
    records.set(key, next)
    return next
  },
}))

const target = (productID: string, quantity: number) => ({
  chain: 'ethereum' as const,
  normalizedRecipientAddress: '0xseller',
  productID,
  quantity,
  recipientAddress: '0xseller',
  stableAmount: quantity,
  unitAmount: 1,
})

const saveOrder = (order: Partial<Order>) => {
  records.set('orders:order', { id: 'order', status: 'completed', ...order })
}
const saveProduct = (product: Partial<Product> & { id: string }) => {
  records.set(`products:${product.id}`, product)
}
const readProduct = (id: string) => mock<Product>(records.get(`products:${id}`))
const readOrder = () => mock<Order>(records.get('orders:order'))

const createReq = () => {
  const req = mockDeep<PayloadRequest>()
  req.payload.db.findOne.mockImplementation(async () => records.get('orders:order') ?? null)
  // Whatever still looks up a live product or variant finds nothing.
  req.payload.findByID.mockRejectedValue(new APIError('Not Found', 404))
  return req
}

describe('Completion of a paid order', () => {
  beforeEach(() => {
    records.clear()
    confirmOrder.mockReset()
  })

  it('confirms the payment of an item whose variant is no longer available', async () => {
    const req = createReq()
    await autoConfirmOrderOnPaymentProofAdd(
      Object.assign(mock<Parameters<CollectionAfterChangeHook>[0]>(), {
        req,
        operation: 'update',
        context: {},
        previousDoc: { paymentProofs: [] },
        doc: {
          id: 'order',
          status: 'processing',
          items: [{ variant: 'removed-variant', quantity: 1 }],
          paymentTargets: [target('product', 1)],
          paymentProofs: [
            { product: 'product', chain: 'ethereum', transactionHash: '0xfixture' },
          ],
        },
      }),
    )
    expect(confirmOrder).toHaveBeenCalledOnce()
  })

  it('counts the remaining products when one of the ordered products was deleted', async () => {
    saveOrder({ paymentTargets: [target('deleted', 1), target('available', 2)] })
    saveProduct({ id: 'available', purchaseCount: 5 })
    await applyOrderPurchaseCounts('order', createReq())
    expect(readProduct('available').purchaseCount).toBe(7)
    expect(readOrder().purchaseCountAppliedAt).toBeTruthy()
  })

  it('adds a limited number of units per order to the purchase count of a product', async () => {
    saveOrder({ customer: 'buyer', paymentTargets: [target('product', 1_000_000)] })
    saveProduct({ id: 'product', createdBy: 'seller', purchaseCount: 5 })
    await applyOrderPurchaseCounts('order', createReq())
    expect(readProduct('product').purchaseCount).toBe(5 + MAX_COUNTED_UNITS_PER_ORDER)
  })

  it("leaves the purchase count unchanged by a seller's own order", async () => {
    saveOrder({ customer: 'seller', paymentTargets: [target('product', 1)] })
    saveProduct({ id: 'product', createdBy: 'seller', purchaseCount: 5 })
    await applyOrderPurchaseCounts('order', createReq())
    expect(readProduct('product').purchaseCount).toBe(5)
    expect(readOrder().purchaseCountAppliedAt).toBeTruthy()
  })

  it('keeps a purchase count that reached its highest value and completes the order', async () => {
    saveOrder({ customer: 'buyer', paymentTargets: [target('product', 2), target('other', 2)] })
    saveProduct({ id: 'product', purchaseCount: Number.MAX_SAFE_INTEGER })
    saveProduct({ id: 'other', purchaseCount: 0 })
    await applyOrderPurchaseCounts('order', createReq())
    expect(readProduct('product').purchaseCount).toBe(Number.MAX_SAFE_INTEGER)
    expect(readProduct('other').purchaseCount).toBe(2)
    expect(readOrder().purchaseCountAppliedAt).toBeTruthy()
  })

  it('goes on to the next completion step when counting fails', async () => {
    const req = createReq()
    req.payload.db.findOne.mockRejectedValue(new Error('Counting failed'))
    const doc = mock<Order>({ id: 'order', status: 'completed' })
    await expect(
      updateProductPurchaseCountAfterOrderValidation(
        Object.assign(mock<Parameters<CollectionAfterChangeHook<Order>>[0]>(), {
          doc,
          previousDoc: mock<Order>({ status: 'processing' }),
          req,
        }),
      ),
    ).resolves.toBe(doc)
    expect(req.payload.logger.error).toHaveBeenCalledOnce()
  })
})
