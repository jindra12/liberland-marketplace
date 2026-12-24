import { beforeEach, describe, expect, it, vi } from 'vitest'
import { verifyTransactionOccurred } from '@/crypto'
import { applyOrderInventory } from '@/commerce/inventory/utils'
import { sendOrderCompletedEmails } from '@/hooks/sendOrderCompletedNotifications'
import { countOrderPurchases } from '@/hooks/updateProductPurchaseCount'
import { cryptoAdapter } from '@/payments/cryptoAdapter'
import { createPaymentFixture, recipientAddress, transactionHash } from './payments/utils'

vi.mock('@/crypto', () => ({ verifyTransactionOccurred: vi.fn() }))
vi.mock('@/commerce/inventory/utils', () => ({ applyOrderInventory: vi.fn() }))
vi.mock('@/hooks/sendOrderCompletedNotifications', () => ({ sendOrderCompletedEmails: vi.fn() }))
vi.mock('@/hooks/updateProductPurchaseCount', () => ({ countOrderPurchases: vi.fn() }))

const verified = {
  orderId: 'order',
  ok: true,
  results: [{ chain: 'ethereum' as const, ok: true, recipientAddress, transactionHash }],
}

const confirm = (fixture: ReturnType<typeof createPaymentFixture>) =>
  cryptoAdapter().confirmOrder({ data: { orderID: 'order' }, req: fixture.req })

/** A second confirmation starts and finishes while the first one is still verifying the payment. */
const confirmTwiceAtOnce = async (fixture: ReturnType<typeof createPaymentFixture>) => {
  const inner: Array<Awaited<ReturnType<typeof confirm>>> = []
  vi.mocked(verifyTransactionOccurred).mockImplementationOnce(async () => {
    inner.push(await confirm(fixture))
    return verified
  })
  return [await confirm(fixture), ...inner]
}

describe('Order status during payment confirmation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(verifyTransactionOccurred).mockResolvedValue(verified)
  })

  it('completes a processing order and links its transaction', async () => {
    const fixture = createPaymentFixture()
    await expect(confirm(fixture)).resolves.toMatchObject({ transactionID: 'transaction' })
    expect(fixture.order).toMatchObject({ status: 'completed', transactions: ['transaction'] })
    expect(countOrderPurchases).toHaveBeenCalledWith('order', fixture.req, 'processing')
    expect(sendOrderCompletedEmails).toHaveBeenCalledTimes(1)
  })

  it.each(['cancelled', 'refunded'] as const)(
    'leaves a %s order as it is and says how to reopen it',
    async (status) => {
      const fixture = createPaymentFixture({ status })
      await expect(confirm(fixture)).rejects.toMatchObject({
        status: 409,
        message: expect.stringMatching(/back to processing/),
      })
      expect(verifyTransactionOccurred).not.toHaveBeenCalled()
      expect(fixture.order.status).toBe(status)
      expect(fixture.transactions).toHaveLength(0)
    },
  )

  it('keeps an administrator decision made while the payment was being verified', async () => {
    const fixture = createPaymentFixture()
    vi.mocked(verifyTransactionOccurred).mockImplementation(async () => {
      fixture.order.status = 'refunded'
      return verified
    })
    await expect(confirm(fixture)).rejects.toMatchObject({ status: 409 })
    expect(fixture.order.status).toBe('refunded')
    expect(sendOrderCompletedEmails).not.toHaveBeenCalled()
  })

  it('only writes the completion while the order is still in the status it was read in', async () => {
    const fixture = createPaymentFixture()
    const read = fixture.req.payload.db.findOne
    Object.assign(fixture.req.payload.db, {
      findOne: async (args: Parameters<typeof read>[0]) => {
        const snapshot = await read(args)
        // The administrator's change lands between this read and the write that follows it.
        fixture.order.status = 'cancelled'
        return snapshot
      },
    })
    await expect(confirm(fixture)).rejects.toMatchObject({ status: 409 })
    expect(fixture.order.status).toBe('cancelled')
  })

  it('answers a repeated confirmation from the stored result', async () => {
    const fixture = createPaymentFixture()
    const [first, second] = await confirmTwiceAtOnce(fixture)
    expect(second).toEqual(first)
    expect(sendOrderCompletedEmails).toHaveBeenCalledTimes(1)
    vi.mocked(verifyTransactionOccurred).mockClear()
    await expect(confirm(fixture)).resolves.toEqual(first)
    expect(verifyTransactionOccurred).not.toHaveBeenCalled()
    expect(sendOrderCompletedEmails).toHaveBeenCalledTimes(1)
    expect(fixture.order.transactions).toEqual(['transaction'])
  })

  it('resumes the stock of a completed order that was paid through hosted checkout', async () => {
    const fixture = createPaymentFixture({
      status: 'completed',
      paymentProofs: [{ product: 'product', chain: 'ethereum', chainId: 8453, transactionHash }],
    })
    await fixture.req.payload.create({
      collection: 'transactions',
      data: { currency: 'USD', paymentMethod: 'crypto', status: 'succeeded' },
    })
    await confirm(fixture)
    expect(countOrderPurchases).toHaveBeenCalledWith('order', fixture.req, 'completed')
    expect(applyOrderInventory).toHaveBeenCalledWith('order', fixture.req)
  })

  it('deducts the stock of an order paid in native coins once, when it completes', async () => {
    const fixture = createPaymentFixture()
    await confirmTwiceAtOnce(fixture)
    await confirm(fixture)
    expect(applyOrderInventory).toHaveBeenCalledTimes(1)
    expect(applyOrderInventory).toHaveBeenCalledWith('order', fixture.req)
  })

  it('leaves the stock of a native order alone when it was completed earlier', async () => {
    const fixture = createPaymentFixture({ status: 'completed' })
    await confirm(fixture)
    await confirm(fixture)
    expect(applyOrderInventory).not.toHaveBeenCalled()
  })

  it('confirms a paid order as usual when its stock has run out and logs the shortfall', async () => {
    const shortfall = new Error('Insufficient inventory')
    vi.mocked(applyOrderInventory).mockRejectedValueOnce(shortfall)
    const fixture = createPaymentFixture()
    await expect(confirm(fixture)).resolves.toEqual({
      message: 'Crypto order confirmed.',
      orderID: 'order',
      transactionID: 'transaction',
    })
    expect(fixture.order.status).toBe('completed')
    expect(sendOrderCompletedEmails).toHaveBeenCalledTimes(1)
    expect(fixture.req.payload.logger.error.mock.calls).toEqual([
      [shortfall, expect.stringContaining('Order order is paid and completed')],
    ])
  })

  it('reports a shortfall to the hosted checkout job, which retries it', async () => {
    vi.mocked(applyOrderInventory).mockRejectedValueOnce(new Error('Insufficient inventory'))
    vi.mocked(verifyTransactionOccurred).mockResolvedValue({
      ...verified,
      results: verified.results.map((result) => ({ ...result, provider: 'thirdweb' as const })),
    })
    const fixture = createPaymentFixture()
    await expect(confirm(fixture)).rejects.toThrow('Insufficient inventory')
    expect(fixture.order.status).toBe('completed')
  })

  it('keeps an order completed when its emails cannot be sent', async () => {
    vi.mocked(sendOrderCompletedEmails).mockRejectedValueOnce(new Error('Mail server is down'))
    const fixture = createPaymentFixture()
    await expect(confirm(fixture)).resolves.toMatchObject({ orderID: 'order' })
    expect(fixture.order.status).toBe('completed')
  })
})
