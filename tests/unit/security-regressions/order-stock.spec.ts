import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Order, Product, Variant } from '@/payload-types'
import { applyOrderInventory } from '@/commerce/inventory/utils'
import { createPaymentFixture } from './payments/utils'

const { stock } = vi.hoisted(() => ({
  stock: { product: {} as Partial<Product>, variant: {} as Partial<Variant> },
}))
vi.mock('@/utilities/atomicUpdates/utils', () => ({
  updateAtomically: async (args: {
    collection: 'orders' | 'products' | 'variants'
    update: (doc: Partial<Order & Product & Variant>) => Promise<Partial<Order>>
  }) => {
    const doc = args.collection === 'variants' ? stock.variant : stock.product
    return Object.assign(doc, args.collection === 'orders' ? {} : await args.update({ ...doc }))
  },
}))

const apply = (items: Order['items']) => {
  const { req } = createPaymentFixture({ status: 'completed', items })
  Object.assign(req.payload.db, {
    findOne: async (args: { collection: string }) =>
      args.collection === 'variants' ? stock.variant : stock.product,
  })
  return applyOrderInventory('order', req)
}

describe('Stock of completed orders', () => {
  beforeEach(() => {
    stock.product = { id: 'product', inventory: 3, unlimitedInventory: false }
    stock.variant = { id: 'variant', inventory: 3, product: 'product' }
  })

  it('deducts limited products and variants once', async () => {
    const items = [
      { product: 'product', quantity: 2 },
      { product: 'product', variant: 'variant', quantity: 1 },
    ]
    await apply(items)
    await apply(items)
    expect(stock.product.inventory).toBe(1)
    expect(stock.variant.inventory).toBe(2)
  })

  it('treats a product without a stock setting as unlimited, like order creation does', async () => {
    stock.product = { id: 'product' }
    stock.variant = { id: 'variant', inventory: 0, product: 'product' }
    await expect(
      apply([
        { product: 'product', quantity: 2 },
        { product: 'product', variant: 'variant', quantity: 1 },
      ]),
    ).resolves.toHaveLength(2)
    expect(stock.product.inventory).toBeUndefined()
    expect(stock.variant.inventory).toBe(0)
  })

  it('says what to do when the stock has run out', async () => {
    stock.product.inventory = 1
    await expect(apply([{ product: 'product', quantity: 2 }])).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/run Update Inventory/),
    })
    expect(stock.product.inventory).toBe(1)
  })
})
