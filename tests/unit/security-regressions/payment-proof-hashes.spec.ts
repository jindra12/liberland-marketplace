import { describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { Payload, PayloadRequest } from 'payload'
import type { Order, PaymentSettlement } from '@/payload-types'
import type { OrderWithPaymentProofs } from '@/crypto/order'
import { getPayloadInstance } from '@/crypto/payload'
import { mergeCustomerPaymentProofs } from '@/crypto/proofs/utils'
import { recordPaymentSettlements } from '@/crypto/settlements/utils'
import type { SupportedChain } from '@/crypto/types'
import { verifyTransactionOccurred } from '@/crypto/verification'
import { verifyTronNativeTransfer } from '@/crypto/verification/tron'

vi.mock('@/crypto/payload', () => ({ getPayloadInstance: vi.fn() }))
// Mock chain I/O only: the real order reader and grouping run.
vi.mock('@/crypto/verification/tron', () => ({ verifyTronNativeTransfer: vi.fn() }))

const tronHash = 'ab'.repeat(32)
const wallet = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'

const createOrder = (paymentProofs: Order['paymentProofs']) =>
  Object.assign(mock<OrderWithPaymentProofs>(), {
    id: 'order',
    status: 'processing',
    createdAt: new Date().toISOString(),
    paymentProofs,
    paymentTargets: ['first', 'second'].map((productID) => ({
      productID,
      chain: 'tron' as const,
      recipientAddress: wallet,
      normalizedRecipientAddress: wallet,
      quantity: 1,
      unitAmount: 10,
      stableAmount: 10,
    })),
    cryptoPrices: [
      {
        chain: 'tron',
        nativePerStable: '4',
        stablePerNative: 0.25,
        fetchedAt: new Date().toISOString(),
      },
    ],
  })

describe('Payment proof transaction hashes', () => {
  it('stores one spelling and recognizes a hash the order already holds', async () => {
    const order = createOrder([
      { product: 'first', chain: 'tron', transactionHash: `0x${tronHash}` },
    ])
    const req = mockDeep<PayloadRequest>()
    await expect(
      mergeCustomerPaymentProofs(
        order,
        [
          { product: 'first', chain: 'tron', transactionHash: `0x${tronHash}` },
          { product: 'first', chain: 'tron', transactionHash: tronHash.toUpperCase() },
        ],
        req,
      ),
    ).resolves.toBeNull()
    const merged = await mergeCustomerPaymentProofs(
      order,
      [
        { product: 'first', chain: 'tron', transactionHash: tronHash },
        { product: 'second', chain: 'tron', transactionHash: ` 0x${tronHash.toUpperCase()} ` },
      ],
      req,
    )
    expect(merged).toHaveLength(2)
    expect(merged?.[1]).toMatchObject({ product: 'second', transactionHash: tronHash })
  })

  it('keeps accepting stored rows in an older format when a client sends them back', async () => {
    const legacy = { product: 'first', chain: 'tron' as const, transactionHash: 'legacy-reference' }
    await expect(
      mergeCustomerPaymentProofs(createOrder([legacy]), [legacy], mockDeep<PayloadRequest>()),
    ).resolves.toBeNull()
  })

  it.each<{ chain: SupportedChain; hash: string }>([
    { chain: 'ethereum', hash: '0x1234' },
    { chain: 'solana', hash: 'not a signature' },
    { chain: 'tron', hash: tronHash.slice(1) },
  ])('explains which $chain hash to send when a new one is malformed', async (fixture) => {
    await expect(
      mergeCustomerPaymentProofs(
        createOrder([]),
        [{ product: 'first', chain: fixture.chain, transactionHash: fixture.hash }],
        mockDeep<PayloadRequest>(),
      ),
    ).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/^Send the full/) })
  })

  it('compares one TRON transfer with the total of every item it is meant to pay', async () => {
    const payload = mockDeep<Payload>()
    vi.mocked(getPayloadInstance).mockResolvedValue(payload)
    payload.findByID.mockResolvedValue(
      createOrder([
        { product: 'first', chain: 'tron', transactionHash: tronHash },
        { product: 'second', chain: 'tron', transactionHash: `0x${tronHash}` },
      ]),
    )
    vi.mocked(verifyTronNativeTransfer).mockResolvedValue({ chain: 'tron', ok: false })
    await verifyTransactionOccurred('order')
    expect(verifyTronNativeTransfer).toHaveBeenCalledTimes(1)
    expect(verifyTronNativeTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ expectedAmount: '80', transactionHash: tronHash }),
    )
  })

  it('honours a claim recorded under an older spelling of the hash', async () => {
    const req = mockDeep<PayloadRequest>()
    const claim = mock<PaymentSettlement>({ key: `tron:0x${tronHash}`, order: 'other-order' })
    req.payload.find.mockImplementation(async (options) => {
      const keys = JSON.stringify(options.where)
      const docs = keys.includes(claim.key) ? [claim] : []
      return {
        docs,
        hasNextPage: false,
        hasPrevPage: false,
        limit: 2,
        page: 1,
        pagingCounter: 1,
        totalDocs: docs.length,
        totalPages: 1,
      }
    })
    await expect(
      recordPaymentSettlements(req, 'order', [{ chain: 'tron', transactionHash: tronHash }]),
    ).rejects.toMatchObject({ status: 409 })
    expect(req.payload.create).not.toHaveBeenCalled()
  })
})
