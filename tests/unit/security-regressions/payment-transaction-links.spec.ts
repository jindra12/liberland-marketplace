import { describe, expect, it, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'
import type { Transaction } from '@/payload-types'
import { verifyTransactionOccurred } from '@/crypto'
import { cryptoAdapter } from '@/payments/cryptoAdapter'
import { createPaymentFixture, recipientAddress, transactionHash } from './payments/utils'

vi.mock('@/crypto', () => ({ verifyTransactionOccurred: vi.fn() }))
vi.mock('@/hooks/sendOrderCompletedNotifications', () => ({ sendOrderCompletedEmails: vi.fn() }))
vi.mock('@/hooks/updateProductPurchaseCount', () => ({ countOrderPurchases: vi.fn() }))

describe('Payment confirmation transaction linkage', () => {
  it('does not create a second transaction when caller visibility hides an existing payment record', async () => {
    const { order, req, transactions } = createPaymentFixture({ transactions: [] })
    transactions.push(mock<Transaction>({ id: 'existing-transaction', order: 'order' }))
    vi.mocked(verifyTransactionOccurred).mockResolvedValue({
      orderId: 'order',
      ok: true,
      results: [{ chain: 'ethereum', ok: true, recipientAddress, transactionHash }],
    })
    await cryptoAdapter().confirmOrder({ data: { orderID: 'order' }, req })
    expect(req.payload.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'transactions' }),
    )
    expect(order).toMatchObject({ status: 'completed', transactions: ['existing-transaction'] })
  })
})
