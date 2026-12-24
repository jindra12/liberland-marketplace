import { describe, expect, it } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { CollectionBeforeChangeHook, Config } from 'payload'

import { getSellerOrderProducts, type SellerOrdersRequest } from '@/graphql/sellerOrders'
import { protectHistoricalVersions } from '@/plugins/addCreatedBy'
import type { Order, Product, User } from '@/payload-types'

type HookArgs = Parameters<CollectionBeforeChangeHook>[0]

const SELLER = 'seller-1'
const OTHER = 'seller-2'

const createUser = (id: string, role: 'admin' | 'user') =>
  mock<User & { collection: 'users' }>({ id, role: [role], collection: 'users' })

const saveProduct = async (
  args: Pick<HookArgs, 'data' | 'operation' | 'originalDoc'>,
  user: HookArgs['req']['user'],
) => {
  const config = protectHistoricalVersions(
    mock<Config>({ collections: [{ slug: 'products', fields: [] }] }),
  )
  const collection = config.collections?.[0]
  const hooks: CollectionBeforeChangeHook[] = collection?.hooks?.beforeChange ?? []
  const req = mockDeep<HookArgs['req']>()
  req.user = user

  return hooks.reduce<Promise<HookArgs['data']>>(
    async (data, hook) =>
      hook({
        ...args,
        collection: mock<HookArgs['collection']>({ slug: 'products' }),
        context: {},
        data: await data,
        req,
      }),
    Promise.resolve(args.data),
  )
}

describe('Product ownership', () => {
  it('records the seller who adds a product as its owner', async () => {
    const data = await saveProduct(
      { data: { name: 'Lamp', createdBy: OTHER }, operation: 'create' },
      createUser(SELLER, 'user'),
    )
    expect(data).toEqual({ name: 'Lamp', createdBy: SELLER })
  })

  it('keeps the owner when a seller edits a product', async () => {
    const data = await saveProduct(
      {
        data: { name: 'Lamp', createdBy: OTHER },
        operation: 'update',
        originalDoc: { id: 'product-1', createdBy: SELLER },
      },
      createUser(SELLER, 'user'),
    )
    expect(data.createdBy).toBe(SELLER)
  })

  it('lets administrators and server code name the owner', async () => {
    const args = { data: { createdBy: OTHER }, operation: 'create' as const }
    expect((await saveProduct(args, createUser('admin-1', 'admin'))).createdBy).toBe(OTHER)
    expect((await saveProduct(args, null)).createdBy).toBe(OTHER)
  })

  it('looks up seller orders by the current owner of the product company', async () => {
    const req = mockDeep<SellerOrdersRequest>()
    req.user = createUser(SELLER, 'user')
    const page = {
      hasNextPage: false,
      hasPrevPage: false,
      limit: 50,
      page: 1,
      pagingCounter: 1,
      totalDocs: 1,
      totalPages: 1,
    }
    const order = mock<Order>({
      id: 'order-1',
      items: [],
      paymentProofs: [
        { id: 'proof-1', chain: 'ethereum', product: 'product-1', transactionHash: '0x1' },
      ],
    })
    const model = mockDeep<SellerOrdersRequest['payload']['db']['collections'][string]>()
    model.distinct.mockResolvedValue(['product-1'])
    model.aggregate.mockResolvedValue([
      { rows: [{ _id: 'order-1', proofID: 'proof-1' }], totals: [{ proofs: 1 }] },
    ])
    Object.assign(req.payload.db, { collections: { orders: model, products: model } })
    req.payload.find.mockResolvedValueOnce({ ...page, docs: [order] })
    req.payload.find.mockResolvedValue({ ...page, docs: mock<Product[]>([]) })

    await getSellerOrderProducts({ limit: 10, page: 1, req })

    // The page of orders and the products shown with it follow the same rule.
    const rule = JSON.stringify({ 'company.createdBy': { equals: SELLER } })
    expect(JSON.stringify(model.buildQuery.mock.calls[0]?.[0].where)).toContain(rule)
    expect(JSON.stringify(req.payload.find.mock.calls[1]?.[0].where)).toContain(rule)
  })
})
