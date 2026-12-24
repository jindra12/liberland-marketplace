import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep, type DeepMockProxy } from 'vitest-mock-extended'
import type { PayloadRequest } from 'payload'
import type { Order, Transaction } from '@/payload-types'
import { verifyTransactionOccurred } from '@/crypto'
import type { VerifyTransactionResult } from '@/crypto/types'
import { cryptoAdapter } from '@/payments/cryptoAdapter'

vi.mock('@/crypto', () => ({ verifyTransactionOccurred: vi.fn() }))
vi.mock('@/commerce/inventory/utils', () => ({ applyOrderInventory: vi.fn() }))

const hash = `0x${'ab'.repeat(32)}`
const recipientAddress = `0x${'11'.repeat(20)}`

const verifyWith = (results: VerifyTransactionResult[]) =>
  vi.mocked(verifyTransactionOccurred).mockResolvedValue({ orderId: 'order', ok: true, results })

const claimedKeys = (req: DeepMockProxy<PayloadRequest>) =>
  req.payload.create.mock.calls
    .map(([options]) => options)
    .filter((options) => options.collection === 'payment-settlements')
    .map((options) => ('key' in options.data ? options.data.key : null))

describe('Payment settlement claims', () => {
  const req = mockDeep<PayloadRequest>()

  beforeEach(() => {
    vi.clearAllMocks()
    // The order is read before the customer's proof reaches it, so this copy has no proofs.
    req.payload.findByID.mockResolvedValue(
      Object.assign(mock<Order>(), {
        id: 'order',
        customer: 'buyer',
        customerEmail: 'buyer@example.test',
        amount: 1000,
        items: [],
        paymentProofs: [],
        paymentTargets: [],
        transactions: [],
      }),
    )
    req.payload.find.mockResolvedValue({
      docs: [],
      totalDocs: 0,
      totalPages: 0,
      page: 1,
      hasNextPage: false,
      hasPrevPage: false,
      limit: 1,
      pagingCounter: 1,
    })
    req.payload.create.mockResolvedValue(mock<Transaction>({ id: 'transaction' }))
  })

  it('claims the transfer that was verified, whatever the first read of the order held', async () => {
    verifyWith([{ chain: 'ethereum', ok: true, recipientAddress, transactionHash: hash }])
    await cryptoAdapter().confirmOrder({ data: { orderID: 'order' }, req })
    expect(claimedKeys(req)).toEqual([`ethereum:${hash}`])
    expect(req.payload.create).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'transactions',
        data: expect.objectContaining({
          crypto: { paymentRef: `ethereum:${recipientAddress}`, txHash: hash },
        }),
      }),
    )
  })

  it('claims every transfer of an order that pays several sellers', async () => {
    verifyWith([
      { chain: 'ethereum', ok: true, recipientAddress, transactionHash: hash },
      { chain: 'ethereum', ok: true, provider: 'thirdweb', recipientAddress, transactionHash: hash },
      { chain: 'solana', ok: true, recipientAddress: 'seller', transactionHash: '1'.repeat(64) },
      { chain: 'solana', ok: true, recipientAddress: 'other', transactionHash: '1'.repeat(64) },
    ])
    await cryptoAdapter().confirmOrder({ data: { orderID: 'order' }, req })
    expect(claimedKeys(req)).toEqual([
      `ethereum:${hash}`,
      `thirdweb:8453:${hash}`,
      `solana:${'1'.repeat(64)}`,
    ])
  })

  it('does not complete an order when verification names no transfer', async () => {
    verifyWith([])
    await expect(
      cryptoAdapter().confirmOrder({ data: { orderID: 'order' }, req }),
    ).rejects.toMatchObject({ status: 409 })
    verifyWith([{ chain: 'ethereum', ok: true, recipientAddress }])
    await expect(
      cryptoAdapter().confirmOrder({ data: { orderID: 'order' }, req }),
    ).rejects.toMatchObject({ status: 409 })
    expect(req.payload.create).not.toHaveBeenCalled()
    expect(req.payload.update).not.toHaveBeenCalled()
  })
})
