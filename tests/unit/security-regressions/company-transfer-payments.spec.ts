import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import { guardedFetch } from 'guarded-fetch'
import type { PayloadRequest } from 'payload'

import { transferCompanyOwnership } from '@/ownership/utils'
import { issueCompanyPaymentSecret, readCompanyPaymentSettings } from '@/payments/integration'
import { deliverPaymentWebhookTask } from '@/payments/task'
import type { User } from '@/payload-types'

vi.mock('guarded-fetch', () => ({ guardedFetch: vi.fn() }))
vi.mock('@/utilities/backendLock/utils', () => ({
  acquireBackendLock: async () => async () => undefined,
}))

type StoredDocument = Record<string, unknown>
type Update = { $set?: StoredDocument; $unset?: StoredDocument }

const store: Record<string, StoredDocument[]> = {}

/** The few MongoDB writes a transfer uses, on documents in memory. */
const createModel = (collection: string) => {
  const updateMany = async (_filter: object, update: Update) => {
    const removed = Object.keys(update.$unset ?? {})
    store[collection] = store[collection].map((doc) =>
      Object.fromEntries(
        Object.entries({ ...doc, ...update.$set }).filter(([key]) => !removed.includes(key)),
      ),
    )
    return { matchedCount: store[collection].length }
  }
  return {
    updateMany,
    updateOne: updateMany,
    deleteMany: async () => {
      store[collection] = []
    },
  }
}

const createReq = (userID: string, role: 'admin' | 'user') => {
  const req = mockDeep<PayloadRequest>()
  const find = async ({ collection }: { collection: string }) => store[collection][0] ?? null
  Object.assign(req, {
    responseHeaders: undefined,
    user: mock<User & { collection: 'users' }>({ id: userID, role: [role], collection: 'users' }),
  })
  Object.assign(req.payload, {
    create: async ({ collection, data }: { collection: string; data: StoredDocument }) => {
      store[collection].push(data)
      return data
    },
    findByID: async ({ collection, id }: { collection: string; id: string }) =>
      collection === 'users' ? { id } : store[collection][0],
    db: {
      collections: {
        'checkout-sessions': createModel('checkout-sessions'),
        companies: createModel('companies'),
        'payment-webhook-credentials': createModel('payment-webhook-credentials'),
      },
      findOne: find,
      versions: { companies: createModel('versions') },
    },
  })
  return req
}

const pendingTransfer = { previousOwnerID: 'seller', newOwnerID: 'buyer', children: [] }

beforeEach(() => {
  vi.mocked(guardedFetch).mockReset()
  store.companies = [
    {
      id: 'company',
      acceptThirdwebDonations: true,
      acceptThirdwebPayments: true,
      createdBy: 'seller',
      ownershipTransfer: pendingTransfer,
      paymentWebhookSecret: 'stored',
      paymentWebhookUrl: 'https://seller.example/webhook',
    },
  ]
  store.versions = [
    { parent: 'company', 'version.paymentWebhookUrl': 'https://seller.example/webhook' },
  ]
  store['payment-webhook-credentials'] = [{ id: 'credential', company: 'company', secret: 'stored' }]
  store['checkout-sessions'] = [
    {
      id: 'session',
      company: 'company',
      notification: { version: 1 },
      status: 'paid',
      webhookUrl: 'https://seller.example/webhook',
    },
  ]
})

const transfer = () =>
  transferCompanyOwnership({
    companyID: 'company',
    newOwnerID: 'buyer',
    req: createReq('staff', 'admin'),
  })

describe('Payments of a transferred company', () => {
  it('leaves the new owner to set up a webhook and a secret', async () => {
    await transfer()
    expect(store.companies[0]).toMatchObject({
      acceptThirdwebDonations: false,
      acceptThirdwebPayments: true,
      createdBy: 'buyer',
    })
    expect(store.versions[0]).not.toHaveProperty(['version.paymentWebhookUrl'])

    const req = createReq('buyer', 'user')
    const settings = await readCompanyPaymentSettings(req, 'company')
    expect(settings.hasWebhookSecret).toBe(false)
    expect(settings.paymentWebhookUrl).toBeUndefined()
    await issueCompanyPaymentSecret(req, 'company', 'generate')
    expect((await readCompanyPaymentSettings(req, 'company')).hasWebhookSecret).toBe(true)
  })

  it('issues no signing secret while a transfer is pending', async () => {
    await expect(
      issueCompanyPaymentSecret(createReq('seller', 'user'), 'company', 'rotate'),
    ).rejects.toMatchObject({ status: 409 })
    expect(store['payment-webhook-credentials']).toHaveLength(1)
  })

  it('drops the notifications that were still on their way', async () => {
    await transfer()
    const handler = deliverPaymentWebhookTask.handler
    if (typeof handler !== 'function') {
      throw new Error('Missing delivery handler')
    }
    await expect(
      handler(
        Object.assign(mock<Parameters<typeof handler>[0]>(), {
          input: { sessionId: 'session' },
          req: createReq('buyer', 'user'),
        }),
      ),
    ).resolves.toEqual({ output: {} })
    expect(guardedFetch).not.toHaveBeenCalled()
  })
})
