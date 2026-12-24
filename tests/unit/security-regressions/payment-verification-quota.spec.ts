import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'
import { verifyTransactionOccurred } from '@/crypto'
import { PAYMENT_LOOKUPS_PER_ATTEMPT, PAYMENT_LOOKUPS_PER_HOUR } from '@/crypto/constants'
import type { Order, User } from '@/payload-types'
import { cryptoAdapter } from '@/payments/cryptoAdapter'
import { createPaymentFixture, transactionHash } from './payments/utils'

vi.mock('@/crypto', () => ({ verifyTransactionOccurred: vi.fn() }))

const createProofs = (products: number): Order['paymentProofs'] =>
  Array.from({ length: products }, (_, index) => ({
    product: `product-${index}`,
    chain: 'ethereum',
    transactionHash,
  }))

const createAttempt = (id: string, products: number, role: User['role'] = []) => {
  const { req } = createPaymentFixture({ paymentProofs: createProofs(products) })
  req.user = Object.assign(mock<NonNullable<typeof req.user>>(), { id, role })
  return (verifiedReceipt?: boolean) =>
    cryptoAdapter().confirmOrder({ data: { orderID: 'order' }, req, verifiedReceipt })
}

const attemptsPerHour = PAYMENT_LOOKUPS_PER_HOUR / PAYMENT_LOOKUPS_PER_ATTEMPT

const useUp = (attempt: ReturnType<typeof createAttempt>) =>
  Array.from({ length: attemptsPerHour }).reduce<Promise<void>>(async (previous) => {
    await previous
    await expect(attempt()).rejects.toMatchObject({ status: 409 })
  }, Promise.resolve())

describe('Payment verification quota', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(verifyTransactionOccurred).mockResolvedValue({
      orderId: 'order',
      ok: false,
      error: 'Not finalized yet.',
      results: [],
    })
  })

  it('answers 429 once a customer has used up the hourly lookups, whatever the order size', async () => {
    const attempt = createAttempt('large-orders', PAYMENT_LOOKUPS_PER_ATTEMPT * 3)
    await useUp(attempt)
    await expect(attempt()).rejects.toMatchObject({
      status: 429,
      data: { retryAfter: expect.any(Number) },
    })
    expect(verifyTransactionOccurred).toHaveBeenCalledTimes(attemptsPerHour)
    await expect(createAttempt('someone-else', 1)()).rejects.toMatchObject({ status: 409 })
  })

  it('still verifies received payments and administrator requests', async () => {
    const attempt = createAttempt('buyer', PAYMENT_LOOKUPS_PER_ATTEMPT)
    await useUp(attempt)
    await expect(attempt()).rejects.toMatchObject({ status: 429 })
    await expect(attempt(true)).rejects.toMatchObject({ status: 409 })
    const administrator = createAttempt('admin', PAYMENT_LOOKUPS_PER_ATTEMPT, ['admin'])
    await useUp(administrator)
    await expect(administrator()).rejects.toMatchObject({ status: 409 })
  })
})
