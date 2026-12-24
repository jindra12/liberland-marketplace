import { afterAll, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import {
  NotFound,
  type CollectionBeforeChangeHook,
  type CollectionBeforeOperationHook,
  type PayloadRequest,
} from 'payload'

import { CARTS_PER_HOUR, MAX_ORDER_ITEMS, ORDERS_PER_HOUR } from '@/commerce/constants'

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

/** Run the collection's hooks in order on the data that Payload is about to store. */
const saveDocument = (
  slug: 'carts' | 'orders',
  operation: 'create' | 'update',
  req: PayloadRequest,
  data: object,
) =>
  getCollection(slug).hooks.beforeChange.reduce<Promise<object>>(
    async (previous, hook) =>
      hook(
        Object.assign(mock<Parameters<CollectionBeforeChangeHook>[0]>(), {
          collection: getCollection(slug),
          context: req.context,
          data: await previous,
          operation,
          originalDoc: operation === 'update' ? data : undefined,
          req,
        }),
      ),
    Promise.resolve(data),
  )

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

  it.each([
    { slug: 'carts' as const, limit: CARTS_PER_HOUR },
    { slug: 'orders' as const, limit: ORDERS_PER_HOUR },
  ])('limits how many $slug one caller creates per hour, not the other callers', async (fixture) => {
    const create = (headers?: Record<string, string>) =>
      startOperation(fixture.slug, 'create', createReq(headers), [{ product: 'product' }])
    const address = { 'x-real-ip': '203.0.113.10' }
    await Promise.all(Array.from({ length: fixture.limit }, () => create(address)))
    await expect(create(address)).rejects.toMatchObject({ status: 429 })
    await create({ 'x-real-ip': '203.0.113.11' })
    await startOperation(fixture.slug, 'update', createReq(address), [{ product: 'product' }])
    // Calls made by this server itself carry no client address and don't share one allowance.
    await Promise.all(Array.from({ length: fixture.limit + 1 }, () => create()))
  })

  it('updates an order whose product is no longer available, but does not create one', async () => {
    const order = { id: 'order', status: 'completed', items: [{ product: 'product', quantity: 1 }] }
    const req = Object.assign(createReq(), {
      payload: mock<PayloadRequest['payload']>({
        findByID: vi.fn().mockRejectedValue(new NotFound()),
      }),
    })
    await expect(saveDocument('orders', 'update', req, order)).resolves.toMatchObject(order)
    await expect(saveDocument('orders', 'create', req, order)).rejects.toMatchObject({
      status: 404,
    })
  })

  it.each([
    { caller: null, stored: null, customer: null, allowed: true },
    { caller: null, stored: null, customer: 'other', allowed: false },
    { caller: 'own', stored: null, customer: 'own', allowed: true },
    { caller: 'own', stored: null, customer: 'other', allowed: false },
    { caller: 'own', stored: 'other', customer: 'own', allowed: false },
    { caller: 'admin', stored: 'other', customer: 'own', allowed: true },
  ])(
    'lets $caller change the customer of a cart from $stored to $customer: $allowed',
    async ({ caller, stored, customer, allowed }) => {
      const field = getCollection('carts').flattenedFields.find(({ name }) => name === 'customer')
      const access = field && 'access' in field ? field.access : undefined
      const user = caller ? { id: caller, role: [caller === 'admin' ? 'admin' : 'user'] } : null
      const args = { data: { customer }, req: Object.assign(createReq(), { user }) }
      expect(await access?.update?.({ ...args, doc: { customer: stored } })).toBe(allowed)
      if (!stored) {
        expect(await access?.create?.(args)).toBe(allowed)
      }
    },
  )

  it('leaves the secret of a cart to the server', async () => {
    const secret = getCollection('carts').flattenedFields.find((field) => field.name === 'secret')
    const access = secret && 'access' in secret ? secret.access : undefined
    const args = { data: { secret: 'chosen' }, req: createReq() }
    expect(await access?.create?.(args)).toBe(false)
    expect(await access?.update?.(args)).toBe(false)
    expect(await access?.read?.(args)).toBe(true)
  })
})
