import { afterAll, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { CollectionBeforeOperationHook, PayloadRequest } from 'payload'

import { MAX_ORDER_ITEMS } from '@/commerce/constants'

vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'unit-test-email',
    defaultFromAddress: 'unit@example.test',
    defaultFromName: 'Unit tests',
    sendEmail: vi.fn(),
  }),
}))

vi.stubEnv('BETTER_AUTH_SECRET', 'unit-test-secret-not-a-production-credential')
vi.stubEnv('PAYLOAD_SECRET', 'unit-test-payload-secret')
vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://backend.example')
vi.stubEnv('NEXT_PUBLIC_FRONTEND_URL', 'https://frontend.example')
// Loads the configured collections only: nothing connects to MongoDB.
const config = await (await import('@/payload.config')).default
afterAll(() => vi.unstubAllEnvs())

const getCollection = (slug: 'carts' | 'orders') => {
  const collection = config.collections.find((entry) => entry.slug === slug)
  if (!collection) {
    throw new Error(`Missing configured ${slug} collection`)
  }
  return collection
}

const createReq = (headers: Record<string, string> = {}): PayloadRequest =>
  Object.assign(mockDeep<PayloadRequest>(), {
    context: {},
    headers: new Headers(headers),
    user: null,
  })

/** Run the collection's hooks in order, the way Payload does before it checks access. */
const startOperation = (
  slug: 'carts' | 'orders',
  operation: 'create' | 'update',
  req: PayloadRequest,
  items: object[],
) => {
  const args = Object.assign(mock<Parameters<CollectionBeforeOperationHook>[0]>(), {
    args: { data: { items }, req },
    context: req.context,
    operation,
    req,
  })
  return getCollection(slug).hooks.beforeOperation.reduce<Promise<unknown>>(
    async (previous, hook) => {
      await previous
      return hook(args)
    },
    Promise.resolve(),
  )
}

describe('Cart and order request boundaries', () => {
  it.each([
    { slug: 'carts' as const, operation: 'create' as const },
    { slug: 'carts' as const, operation: 'update' as const },
    { slug: 'orders' as const, operation: 'create' as const },
  ])('limits the items of a $slug $operation before the operation starts', async (fixture) => {
    const items = Array.from({ length: MAX_ORDER_ITEMS + 1 }, () => ({ product: 'product' }))
    await expect(
      startOperation(fixture.slug, fixture.operation, createReq(), items),
    ).rejects.toMatchObject({ status: 400 })
    await startOperation(fixture.slug, fixture.operation, createReq(), items.slice(1))
  })
})
