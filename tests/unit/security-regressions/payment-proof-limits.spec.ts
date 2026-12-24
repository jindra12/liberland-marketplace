import { describe, expect, it } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { PayloadRequest } from 'payload'
import type { Order } from '@/payload-types'
import { PAYMENT_PROOFS_PER_PRODUCT } from '@/crypto/constants'
import { assertPaymentProofCount, mergeCustomerPaymentProofs } from '@/crypto/proofs/utils'

const createProofs = (count: number, start = 0): NonNullable<Order['paymentProofs']> =>
  Array.from({ length: count }, (_, index) => ({
    product: 'product',
    chain: 'ethereum',
    transactionHash: `0x${(start + index).toString(16).padStart(64, '0')}`,
  }))

const createOrder = (paymentProofs: Order['paymentProofs']) =>
  Object.assign(mock<Order>(), {
    id: 'order',
    status: 'processing',
    items: [{ product: 'product', quantity: 1 }],
    paymentProofs,
    paymentTargets: [
      {
        productID: 'product',
        chain: 'ethereum' as const,
        recipientAddress: `0x${'11'.repeat(20)}`,
        normalizedRecipientAddress: `0x${'11'.repeat(20)}`,
        quantity: 1,
        unitAmount: 10,
        stableAmount: 10,
      },
    ],
  })

describe('Payment proof limits', () => {
  it('leaves room for corrected proofs and explains the limit beyond it', async () => {
    const stored = createProofs(PAYMENT_PROOFS_PER_PRODUCT - 1)
    const req = mockDeep<PayloadRequest>()
    await expect(
      mergeCustomerPaymentProofs(
        createOrder(stored),
        createProofs(PAYMENT_PROOFS_PER_PRODUCT),
        req,
      ),
    ).resolves.toHaveLength(PAYMENT_PROOFS_PER_PRODUCT)
    await expect(
      mergeCustomerPaymentProofs(
        createOrder(stored),
        createProofs(PAYMENT_PROOFS_PER_PRODUCT + 1),
        req,
      ),
    ).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/at most 20/) })
  })

  it('refuses an oversized list by its length alone', () => {
    expect(() => assertPaymentProofCount(createOrder([]), PAYMENT_PROOFS_PER_PRODUCT)).not.toThrow()
    expect(() => assertPaymentProofCount(createOrder([]), PAYMENT_PROOFS_PER_PRODUCT + 1)).toThrow(
      /at most 20 payment proofs/,
    )
  })

  it('lets a client send back an order that already holds more rows', async () => {
    const stored = createProofs(PAYMENT_PROOFS_PER_PRODUCT * 2)
    const order = createOrder(stored)
    expect(() => assertPaymentProofCount(order, stored.length)).not.toThrow()
    await expect(
      mergeCustomerPaymentProofs(order, stored, mockDeep<PayloadRequest>()),
    ).resolves.toBeNull()
  })
})
