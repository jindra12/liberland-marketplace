import { beforeEach, describe, expect, it, vi } from 'vitest'
import { verifyTransactionOccurred } from '@/crypto'
import type { VerifyTransactionResult } from '@/crypto/types'
import { cryptoAdapter } from '@/payments/cryptoAdapter'
import { createPaymentFixture, recipientAddress, transactionHash as hash } from './payments/utils'

vi.mock('@/crypto', () => ({ verifyTransactionOccurred: vi.fn() }))
vi.mock('@/commerce/inventory/utils', () => ({ applyOrderInventory: vi.fn() }))
vi.mock('@/hooks/sendOrderCompletedNotifications', () => ({ sendOrderCompletedEmails: vi.fn() }))
vi.mock('@/hooks/updateProductPurchaseCount', () => ({ countOrderPurchases: vi.fn() }))

const verifyWith = (results: VerifyTransactionResult[]) =>
  vi.mocked(verifyTransactionOccurred).mockResolvedValue({ orderId: 'order', ok: true, results })

describe('Payment settlement claims', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('claims the transfer that was verified, whatever the first read of the order held', async () => {
    // The order is read before the customer's proof reaches it, so this copy has no proofs.
    const { claims, req, transactions } = createPaymentFixture({ paymentProofs: [] })
    verifyWith([{ chain: 'ethereum', ok: true, recipientAddress, transactionHash: hash }])
    await cryptoAdapter().confirmOrder({ data: { orderID: 'order' }, req })
    expect(claims.map((claim) => claim.key)).toEqual([`ethereum:${hash}`])
    expect(transactions[0].crypto).toEqual({
      paymentRef: `ethereum:${recipientAddress}`,
      txHash: hash,
    })
  })

  it('claims every transfer of an order that pays several sellers', async () => {
    verifyWith([
      { chain: 'ethereum', ok: true, recipientAddress, transactionHash: hash },
      {
        chain: 'ethereum',
        ok: true,
        provider: 'thirdweb',
        recipientAddress,
        transactionHash: hash,
      },
      { chain: 'solana', ok: true, recipientAddress: 'seller', transactionHash: '1'.repeat(64) },
      { chain: 'solana', ok: true, recipientAddress: 'other', transactionHash: '1'.repeat(64) },
    ])
    const { claims, req } = createPaymentFixture()
    await cryptoAdapter().confirmOrder({ data: { orderID: 'order' }, req })
    expect(claims.map((claim) => claim.key)).toEqual([
      `ethereum:${hash}`,
      `thirdweb:8453:${hash}`,
      `solana:${'1'.repeat(64)}`,
    ])
  })

  it('does not complete an order when verification names no transfer', async () => {
    const { claims, order, req } = createPaymentFixture()
    verifyWith([])
    await expect(
      cryptoAdapter().confirmOrder({ data: { orderID: 'order' }, req }),
    ).rejects.toMatchObject({ status: 409 })
    verifyWith([{ chain: 'ethereum', ok: true, recipientAddress }])
    await expect(
      cryptoAdapter().confirmOrder({ data: { orderID: 'order' }, req }),
    ).rejects.toMatchObject({ status: 409 })
    expect(claims).toHaveLength(0)
    expect(order.status).toBe('processing')
  })
})
