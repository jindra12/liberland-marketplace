import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Types } from 'mongoose'
import { createLocalReq } from 'payload'

import { getSellerOrderProducts } from '@/graphql/sellerOrders'
import { createMongoSecurityFixture } from './mongo/utils'

vi.mock('@/utilities/sendAuthEmail', () => ({ sendAuthEmail: vi.fn() }))
vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'isolated-email',
    defaultFromAddress: 'fixture@example.test',
    defaultFromName: 'Fixture',
    sendEmail: vi.fn(),
  }),
}))

const payload = await createMongoSecurityFixture()
const sellerId = new Types.ObjectId()
const otherSellerId = new Types.ObjectId()
const buyerId = new Types.ObjectId()
const productId = new Types.ObjectId()
const otherProductId = new Types.ObjectId()
const orderIds = Array.from({ length: 5 }, () => new Types.ObjectId())

const proof = (product: Types.ObjectId, index: number, state: object = {}) => ({
  id: new Types.ObjectId().toHexString(),
  product,
  chain: 'ethereum',
  transactionHash: `0x${String(index).padStart(64, '0')}`,
  fulfilled: false,
  rejected: false,
  ...state,
})

const signIn = async (id: Types.ObjectId) =>
  createLocalReq(
    { user: await payload.findByID({ collection: 'users', id: id.toHexString(), depth: 0 }) },
    payload,
  )

beforeEach(async () => {
  await payload.db.collections.users.collection.insertMany(
    [sellerId, otherSellerId, buyerId].map((_id, index) => ({
      _id,
      name: `User ${index}`,
      email: `seller-orders-${index}@example.test`,
      emailVerified: true,
      role: ['user'],
    })),
  )
  await payload.db.collections.products.collection.insertMany([
    { _id: productId, name: 'Own product', createdBy: sellerId, _status: 'published' },
    { _id: otherProductId, name: 'Other product', createdBy: otherSellerId, _status: 'published' },
  ])
  // The newest order comes first. Every order also holds a proof for the other seller.
  await payload.db.collections.orders.collection.insertMany(
    orderIds.map((_id, index) => ({
      _id,
      status: 'processing',
      customer: buyerId,
      customerEmail: 'buyer@example.test',
      createdAt: new Date(Date.UTC(2026, 0, 10 - index)),
      updatedAt: new Date(Date.UTC(2026, 0, 10 - index)),
      items: [
        { product: productId, quantity: index + 1 },
        { product: otherProductId, quantity: 9 },
      ],
      paymentProofs: [
        proof(otherProductId, index * 2),
        proof(productId, index * 2 + 1, { fulfilled: index === 0 }),
      ],
    })),
  )
})

afterEach(async () => {
  await Promise.all(
    ['users', 'products', 'orders'].map((name) => payload.db.collections[name].deleteMany({})),
  )
  await Promise.all(Object.values(payload.db.versions).map((model) => model.deleteMany({})))
})

describe('Seller order list', () => {
  it("pages through the proofs for the seller's own products, newest order first", async () => {
    const req = await signIn(sellerId)
    const reads = vi.spyOn(payload, 'find')
    const page = await getSellerOrderProducts({ limit: 2, page: 2, req })
    expect(page).toMatchObject({
      totalDocs: 5,
      totalPages: 3,
      hasNextPage: true,
      hasPrevPage: true,
    })
    expect(page.docs.map((doc) => doc.orderId)).toEqual(
      orderIds.slice(2, 4).map((id) => id.toHexString()),
    )
    expect(page.docs.map((doc) => doc.quantity)).toEqual([3, 4])
    expect(new Set(page.docs.map((doc) => doc.productId))).toEqual(
      new Set([productId.toHexString()]),
    )
    const orderReads = reads.mock.calls.filter(([options]) => options.collection === 'orders')
    expect(orderReads).toHaveLength(1)
  })

  it('filters by the state of a proof', async () => {
    const req = await signIn(sellerId)
    const fulfilled = await getSellerOrderProducts({ fulfilled: true, req })
    expect(fulfilled.docs.map((doc) => doc.orderId)).toEqual([orderIds[0].toHexString()])
    const open = await getSellerOrderProducts({ fulfilled: false, rejected: false, req })
    expect(open.totalDocs).toBe(4)
  })
})
