import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { PaginatedDocs, PayloadRequest } from 'payload'
import type { CheckoutSession } from '@/payload-types'
import { CHECKOUT_SETTLEMENT } from '@/payments/constants'
import { parseThirdwebPayment } from '@/payments/provider'
import { acceptThirdwebPayment } from '@/payments/service'

vi.mock('@/payments/provider', () => ({ parseThirdwebPayment: vi.fn() }))

const publicId = '7c0b5a52-3c5e-4a0e-9d0f-0d7a3f1f6a10'
const receiver = `0x${'11'.repeat(20)}`
const createdAt = '2026-11-06T12:00:00.000Z'
const expiresAt = '2026-11-07T12:00:00.000Z'

const settle = async (confirmedAt: string) => {
  vi.setSystemTime(new Date(confirmedAt))
  const session = Object.assign(mock<CheckoutSession>(), {
    amountUsdCents: 1000,
    company: 'company',
    createdAt,
    deliveredAt: null,
    expiresAt,
    externalReference: null,
    id: 'session',
    kind: 'product',
    product: 'product',
    publicId,
    quantity: 1,
    receiver,
    status: 'pending',
  })
  const req = mockDeep<PayloadRequest>()
  Object.assign(req, { headers: new Headers() })
  req.payload.find.mockResolvedValue(
    Object.assign(mock<PaginatedDocs<CheckoutSession>>(), { docs: [session] }),
  )
  const updateOne = vi.fn()
  Object.assign(req.payload.db, { updateOne })
  const response = await acceptThirdwebPayment(req, '{}')
  return { data: updateOne.mock.lastCall?.[0].data, queue: req.payload.jobs.queue, response }
}

describe('Hosted payment notifications', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.stubEnv('THIRDWEB_WEBHOOK_SECRET', 'provider-secret')
    vi.mocked(parseThirdwebPayment).mockResolvedValue({
      type: 'pay.onramp-transaction',
      version: 2,
      data: {
        amount: 10_000_000n,
        currency: 'USD',
        currencyAmount: 10,
        id: 'payment',
        onramp: 'provider',
        purchaseData: { nswapSessionId: publicId },
        receiver,
        status: 'COMPLETED',
        token: {
          address: CHECKOUT_SETTLEMENT.tokenAddress,
          chainId: CHECKOUT_SETTLEMENT.chainId,
          decimals: CHECKOUT_SETTLEMENT.decimals,
          name: 'USD Coin',
          priceUsd: 1,
          symbol: CHECKOUT_SETTLEMENT.symbol,
        },
        transactionHash: `0x${'ab'.repeat(32)}`,
      },
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it.each([
    ['before the session expires', '2026-11-07T11:59:59.000Z', false],
    ['after the session expired', '2026-12-24T12:00:00.000Z', true],
  ])('records a payment confirmed %s and says so', async (_, confirmedAt, confirmedAfterExpiry) => {
    const { data, queue, response } = await settle(confirmedAt)
    expect(response).toEqual({ accepted: true, completed: true })
    expect(queue).toHaveBeenCalledTimes(1)
    expect(data).toMatchObject({
      status: 'paid',
      notification: {
        type: 'payment.completed',
        version: 1,
        sessionId: publicId,
        session: { createdAt, expiresAt, confirmedAfterExpiry },
      },
    })
  })
})
