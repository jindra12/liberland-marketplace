import { APIError, type GraphQLExtension, type PayloadRequest } from 'payload'
import type { Where } from 'payload'
import type { Types } from 'mongoose'
import { GRAPHQL_MAX_INT } from 'graphql'

import { isAdminUser } from '@/access/admin'
import type { Order, Product } from '@/payload-types'
import { toStringID } from '@/utilities/toStringID'
import { updateAtomically } from '@/utilities/atomicUpdates/utils'
import chunk from 'lodash/chunk.js'

type GraphQLContext = {
  req: PayloadRequest
}

type GraphQLFactory = typeof import('graphql')

type SellerOrderPaymentProof = {
  chainId?: number | null
  product: string | Product
  chain: 'ethereum' | 'solana' | 'tron'
  transactionHash: string
  fulfilled?: boolean | null
  rejected?: boolean | null
  id?: string | null
}

type SellerOrderDoc = Omit<
  Pick<
    Order,
    'createdAt' | 'customerEmail' | 'id' | 'items' | 'payerAddress' | 'shippingAddress' | 'status'
  >,
  never
> & {
  paymentProofs?: SellerOrderPaymentProof[] | null
}

type SellerProductDoc = Pick<
  Product,
  'company' | 'createdBy' | 'createdAt' | 'id' | 'name' | 'updatedAt'
>

export type SellerOrdersRequest = PayloadRequest

type SellerOrderProductsArgs = {
  fulfilled?: boolean | null
  rejected?: boolean | null
  limit?: number | null
  page?: number | null
}

type UpdateSellerOrderProductFulfilledArgs = {
  fulfilled: boolean
  orderId: string
  paymentProofId: string
}

type UpdateSellerOrderProductRejectedArgs = {
  orderId: string
  paymentProofId: string
  rejected: boolean
}

type SellerOrderProductPaymentProof = {
  chain: 'ethereum' | 'solana' | 'tron'
  fulfilled: boolean
  id: string
  rejected: boolean
  transactionHash: string
}

type SellerOrderProductListing = {
  chainId?: number | null
  id: string
  chain: 'ethereum' | 'solana' | 'tron'
  fulfilled: boolean
  customerEmail: string | null | undefined
  orderCreatedAt: string
  orderId: string
  orderStatus: string
  payerAddress: string | null | undefined
  paymentProof: SellerOrderProductPaymentProof
  paymentProofId: string
  product: SellerProductDoc
  productId: string
  quantity: number
  shippingAddress: SellerOrderDoc['shippingAddress']
  transactionHash: string
  rejected: boolean
}

type SellerOrderProductsPage = {
  docs: SellerOrderProductListing[]
  hasNextPage: boolean
  hasPrevPage: boolean
  limit: number
  page: number
  totalDocs: number
  totalPages: number
}

/** References to the payment proofs on one page; the orders themselves are loaded separately. */
type SellerProofPage = {
  rows: Array<{ orderID: string; proofID: string }>
  totalDocs: number
}

type SellerProofAggregate = {
  rows: Array<{ _id: Types.ObjectId; proofID: string }>
  totals: Array<{ proofs: number }>
}

type ProductCatalog = {
  ids: string[]
  products: Map<string, SellerProductDoc>
}

type OrderItemRow = NonNullable<SellerOrderDoc['items']>[number]

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100
let shippingAddressType: import('graphql').GraphQLObjectType | null = null

const getExistingField = ({ fields, name }: { fields: Record<string, unknown>; name: string }) => {
  const field = fields[name]

  if (!field || typeof field !== 'object' || !('type' in field)) {
    throw new Error(`Missing GraphQL field: ${name}`)
  }

  return field as { type: import('graphql').GraphQLOutputType }
}

const buildShippingAddressType = (graphQL: GraphQLFactory) => {
  if (shippingAddressType) {
    return shippingAddressType
  }

  shippingAddressType = new graphQL.GraphQLObjectType({
    fields: {
      addressLine1: {
        type: graphQL.GraphQLString,
      },
      addressLine2: {
        type: graphQL.GraphQLString,
      },
      city: {
        type: graphQL.GraphQLString,
      },
      company: {
        type: graphQL.GraphQLString,
      },
      country: {
        type: graphQL.GraphQLString,
      },
      firstName: {
        type: graphQL.GraphQLString,
      },
      lastName: {
        type: graphQL.GraphQLString,
      },
      phone: {
        type: graphQL.GraphQLString,
      },
      postalCode: {
        type: graphQL.GraphQLString,
      },
      state: {
        type: graphQL.GraphQLString,
      },
      title: {
        type: graphQL.GraphQLString,
      },
    },
    name: 'SellerOrderShippingAddress',
  })

  return shippingAddressType
}

const requireAuthorizedUser = ({
  graphQL,
  req,
}: {
  graphQL: GraphQLFactory
  req: PayloadRequest
}) => {
  if (!req.user) {
    throw new graphQL.GraphQLError('Unauthorized.', {
      extensions: {
        code: 'UNAUTHORIZED',
      },
    })
  }
}

const getUserID = (user: SellerOrdersRequest['user']): string | null => {
  if (!user?.id) {
    return null
  }

  return String(user.id)
}

/** Products whose orders a seller handles. Those of a company go to whoever owns the company now. */
const getOwnedProductsWhere = (userID: string, isAdmin: boolean): Where => ({
  and: [
    { createdBy: { equals: userID } },
    ...(isAdmin
      ? []
      : [{ or: [{ company: { exists: false } }, { 'company.createdBy': { equals: userID } }] }]),
  ],
})

const loadProductCatalog = async ({
  req,
  productIDs,
}: {
  req: SellerOrdersRequest
  productIDs: string[]
}): Promise<ProductCatalog> => {
  const userID = getUserID(req.user)
  if (!userID) {
    return {
      ids: [],
      products: new Map<string, SellerProductDoc>(),
    }
  }

  const ownedByUserWhere = getOwnedProductsWhere(userID, isAdminUser(req.user))

  const productDocs = await chunk(Array.from(new Set(productIDs)), 100).reduce(
    async (previous, ids) => {
      const docs = await previous
      const products = await req.payload.find({
        collection: 'products',
        depth: 0,
        limit: 100,
        overrideAccess: true,
        pagination: true,
        req,
        select: {
          createdBy: true,
          company: true,
          createdAt: true,
          id: true,
          name: true,
          updatedAt: true,
        },
        sort: '-createdAt',
        where: { and: [ownedByUserWhere, { id: { in: ids } }] },
      })
      return [...docs, ...products.docs]
    },
    Promise.resolve<SellerProductDoc[]>([]),
  )

  const productEntries = productDocs
    .map((product) => {
      const productID = toStringID(product.id)
      if (!productID) {
        return null
      }

      return [productID, product] as const
    })
    .filter((entry): entry is readonly [string, SellerProductDoc] => Boolean(entry))

  return {
    ids: productEntries.map(([productID]) => productID),
    products: new Map(productEntries),
  }
}

const getOrderProductQuantity = ({
  items,
  productID,
}: {
  items: OrderItemRow[] | null | undefined
  productID: string
}): number => {
  if (!Array.isArray(items)) {
    return 0
  }

  const quantity = items.reduce((total, item) => {
    if (toStringID(item.product) !== productID) {
      return total
    }

    return total + Number(item.quantity ?? 0)
  }, 0)

  // GraphQL can't return a larger integer, and one such order would fail the whole list.
  return Math.min(quantity, GRAPHQL_MAX_INT)
}

/**
 * Pick one page of a seller's payment proofs in the database. Only the proofs on that page are loaded
 * afterwards, however many orders and proofs there are.
 */
const findProofPage = async ({
  fulfilled,
  rejected,
  limit,
  page,
  req,
  userID,
}: {
  fulfilled?: boolean | null
  rejected?: boolean | null
  limit: number
  page: number
  req: SellerOrdersRequest
  userID: string
}): Promise<SellerProofPage> => {
  const { orders, products } = req.payload.db.collections
  const ownedIDs = await products.distinct(
    '_id',
    await products.buildQuery({
      payload: req.payload,
      where: { and: [getOwnedProductsWhere(userID, isAdminUser(req.user)), { deletedAt: { exists: false } }] },
    }),
  )
  // Older rows hold the product's ID as text.
  const productFilter = { $in: ownedIDs.flatMap((id) => [id, String(id)]) }
  const stateFilter = (state: boolean) => (state ? true : { $ne: true })
  const [result] = await orders.aggregate<SellerProofAggregate>([
    { $match: { 'paymentProofs.product': productFilter } },
    {
      $project: {
        createdAt: 1,
        'paymentProofs.fulfilled': 1,
        'paymentProofs.id': 1,
        'paymentProofs.product': 1,
        'paymentProofs.rejected': 1,
      },
    },
    { $unwind: { path: '$paymentProofs', includeArrayIndex: 'position' } },
    {
      $match: {
        'paymentProofs.id': { $type: 'string' },
        'paymentProofs.product': productFilter,
        ...(typeof fulfilled === 'boolean'
          ? { 'paymentProofs.fulfilled': stateFilter(fulfilled) }
          : {}),
        ...(typeof rejected === 'boolean'
          ? { 'paymentProofs.rejected': stateFilter(rejected) }
          : {}),
      },
    },
    { $sort: { createdAt: -1, _id: -1, position: 1 } },
    {
      $facet: {
        rows: [
          { $skip: (page - 1) * limit },
          { $limit: limit },
          { $project: { proofID: '$paymentProofs.id' } },
        ],
        totals: [{ $count: 'proofs' }],
      },
    },
  ])

  return {
    rows: result.rows.map((row) => ({ orderID: String(row._id), proofID: row.proofID })),
    totalDocs: result.totals[0]?.proofs ?? 0,
  }
}

const buildListing = async ({
  fulfilled,
  rejected,
  limit,
  page,
  req,
}: {
  fulfilled?: boolean | null
  rejected?: boolean | null
  limit: number
  page: number
  req: SellerOrdersRequest
}): Promise<SellerOrderProductsPage> => {
  const userID = getUserID(req.user)
  const { rows, totalDocs } = userID
    ? await findProofPage({ fulfilled, rejected, limit, page, req, userID })
    : { rows: [], totalDocs: 0 }
  const totalPages = Math.ceil(totalDocs / limit)
  const pageInfo = {
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
    limit,
    page,
    totalDocs,
    totalPages,
  }
  if (rows.length === 0) {
    return { docs: [], ...pageInfo }
  }

  const orders = (await req.payload.find({
    collection: 'orders',
    depth: 0,
    limit,
    overrideAccess: true,
    pagination: false,
    req,
    select: {
      createdAt: true,
      customerEmail: true,
      items: true,
      payerAddress: true,
      paymentProofs: true,
      shippingAddress: true,
      status: true,
    },
    where: { id: { in: Array.from(new Set(rows.map((row) => row.orderID))) } },
  })) as { docs: SellerOrderDoc[] }
  const entries = rows.flatMap((row) => {
    const order = orders.docs.find((doc) => String(doc.id) === row.orderID)
    const paymentProof = order?.paymentProofs?.find((proof) => proof.id === row.proofID)
    const productID = toStringID(paymentProof?.product)
    return order && paymentProof && productID
      ? [{ order, paymentProof, productID, proofID: row.proofID }]
      : []
  })
  const productCatalog = await loadProductCatalog({
    req,
    productIDs: entries.map((entry) => entry.productID),
  })

  return {
    docs: entries.flatMap(({ order, paymentProof, productID, proofID }) => {
      const product = productCatalog.products.get(productID)
      if (!product) {
        return []
      }
      const isFulfilled = Boolean(paymentProof.fulfilled)
      const isRejected = Boolean(paymentProof.rejected)

      return [
        {
          id: proofID,
          chainId: paymentProof.chainId,
          chain: paymentProof.chain,
          fulfilled: isFulfilled,
          customerEmail: order.customerEmail,
          orderCreatedAt: order.createdAt,
          orderId: order.id,
          orderStatus: String(order.status ?? ''),
          payerAddress: order.payerAddress,
          paymentProof: {
            chain: paymentProof.chain,
            fulfilled: isFulfilled,
            id: proofID,
            rejected: isRejected,
            transactionHash: paymentProof.transactionHash,
          },
          paymentProofId: proofID,
          product,
          productId: productID,
          quantity: getOrderProductQuantity({
            items: order.items,
            productID,
          }),
          shippingAddress: order.shippingAddress,
          rejected: isRejected,
          transactionHash: paymentProof.transactionHash,
        },
      ]
    }),
    ...pageInfo,
  }
}

export const getSellerOrderProducts = async ({
  fulfilled,
  rejected,
  limit,
  page,
  req,
}: {
  fulfilled?: boolean | null
  rejected?: boolean | null
  limit?: number | null
  page?: number | null
  req: SellerOrdersRequest
}): Promise<SellerOrderProductsPage> => {
  const normalizedLimit = Math.max(1, Math.min(Number(limit ?? DEFAULT_LIMIT), MAX_LIMIT))
  const normalizedPage = Math.max(1, Number(page ?? 1))
  return buildListing({
    fulfilled,
    rejected,
    limit: normalizedLimit,
    page: normalizedPage,
    req,
  })
}

const updateSellerOrderProductState = async ({
  paymentProofKey,
  paymentProofValue,
  orderId,
  paymentProofId,
  req,
}: {
  orderId: string
  paymentProofId: string
  paymentProofKey: 'fulfilled' | 'rejected'
  paymentProofValue: boolean
  req: SellerOrdersRequest
}): Promise<SellerOrderProductListing> => {
  const order = await updateAtomically({
    collection: 'orders',
    id: orderId,
    req,
    update: async (current) => {
      const proof = current.paymentProofs?.find((entry) => toStringID(entry.id) === paymentProofId)
      if (!proof) {
        throw new APIError('Payment proof not found.', 404)
      }
      const productID = toStringID(proof.product)
      if (!productID) {
        throw new APIError('Payment proof is missing a product.', 409)
      }
      const catalog = await loadProductCatalog({ req, productIDs: [productID] })
      if (!catalog.products.has(productID)) {
        throw new APIError('You do not own this product.', 403)
      }
      if (paymentProofKey === 'fulfilled' && paymentProofValue && current.status !== 'completed') {
        throw new APIError('Fulfillment requires a verified completed order.', 409)
      }
      const opposite = paymentProofKey === 'fulfilled' ? 'rejected' : 'fulfilled'
      if (Boolean(proof[paymentProofKey]) === paymentProofValue && !proof[opposite]) {
        return null
      }
      return {
        paymentProofs: current.paymentProofs!.map((entry) =>
          toStringID(entry.id) === paymentProofId
            ? { ...entry, [paymentProofKey]: paymentProofValue, [opposite]: false }
            : entry,
        ),
      }
    },
  })
  const currentProof = order.paymentProofs!.find(
    (entry) => toStringID(entry.id) === paymentProofId,
  )!
  const productID = toStringID(currentProof.product)!
  const productCatalog = await loadProductCatalog({ req, productIDs: [productID] })
  const product = productCatalog.products.get(productID)!
  return {
    id: paymentProofId,
    chain: currentProof.chain,
    chainId: currentProof.chainId,
    fulfilled: Boolean(currentProof.fulfilled),
    customerEmail: order.customerEmail,
    orderCreatedAt: order.createdAt,
    orderId: order.id,
    orderStatus: String(order.status ?? ''),
    payerAddress: order.payerAddress,
    paymentProof: {
      chain: currentProof.chain,
      fulfilled: Boolean(currentProof.fulfilled),
      id: paymentProofId,
      rejected: Boolean(currentProof.rejected),
      transactionHash: currentProof.transactionHash,
    },
    paymentProofId,
    product,
    productId: productID,
    quantity: getOrderProductQuantity({
      items: order.items,
      productID,
    }),
    shippingAddress: order.shippingAddress,
    rejected: Boolean(currentProof.rejected),
    transactionHash: currentProof.transactionHash,
  }
}
export const updateSellerOrderProductFulfilled = async ({
  fulfilled,
  orderId,
  paymentProofId,
  req,
}: UpdateSellerOrderProductFulfilledArgs & {
  req: SellerOrdersRequest
}): Promise<SellerOrderProductListing> => {
  return updateSellerOrderProductState({
    orderId,
    paymentProofId,
    paymentProofKey: 'fulfilled',
    paymentProofValue: fulfilled,
    req,
  })
}

export const updateSellerOrderProductRejected = async ({
  orderId,
  paymentProofId,
  rejected,
  req,
}: UpdateSellerOrderProductRejectedArgs & {
  req: SellerOrdersRequest
}): Promise<SellerOrderProductListing> => {
  return updateSellerOrderProductState({
    orderId,
    paymentProofId,
    paymentProofKey: 'rejected',
    paymentProofValue: rejected,
    req,
  })
}

export const sellerOrderGraphQLQueries: GraphQLExtension = (graphQL: GraphQLFactory, context) => {
  const productField = getExistingField({
    fields: context.Query.fields,
    name: 'Product',
  })
  const shippingAddressType = buildShippingAddressType(graphQL)

  const paymentProofType = new graphQL.GraphQLObjectType({
    fields: {
      chain: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      fulfilled: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
      rejected: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
      id: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      transactionHash: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
    },
    name: 'SellerOrderProductPaymentProof',
  })

  const sellerOrderProductType = new graphQL.GraphQLObjectType({
    fields: {
      chainId: { type: graphQL.GraphQLInt },
      chain: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      fulfilled: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
      rejected: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
      orderCreatedAt: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      id: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      orderId: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      orderStatus: {
        type: graphQL.GraphQLString,
      },
      customerEmail: {
        type: graphQL.GraphQLString,
      },
      payerAddress: {
        type: graphQL.GraphQLString,
      },
      paymentProof: {
        type: new graphQL.GraphQLNonNull(paymentProofType),
      },
      paymentProofId: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      product: {
        type: productField.type,
      },
      productId: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      quantity: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
      shippingAddress: {
        type: shippingAddressType,
      },
      transactionHash: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
    },
    name: 'SellerOrderProduct',
  })

  const sellerOrderProductsPageType = new graphQL.GraphQLObjectType({
    fields: {
      docs: {
        type: new graphQL.GraphQLNonNull(
          new graphQL.GraphQLList(new graphQL.GraphQLNonNull(sellerOrderProductType)),
        ),
      },
      hasNextPage: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
      hasPrevPage: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
      limit: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
      page: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
      totalDocs: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
      totalPages: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
    },
    name: 'SellerOrderProductsPage',
  })

  return {
    sellerOrderProducts: {
      args: {
        fulfilled: {
          type: graphQL.GraphQLBoolean,
        },
        rejected: {
          type: graphQL.GraphQLBoolean,
        },
        limit: {
          type: graphQL.GraphQLInt,
        },
        page: {
          type: graphQL.GraphQLInt,
        },
      },
      resolve: async (_source: unknown, args: SellerOrderProductsArgs, context: GraphQLContext) => {
        requireAuthorizedUser({
          graphQL,
          req: context.req,
        })

        return getSellerOrderProducts({
          fulfilled: args.fulfilled ?? null,
          rejected: args.rejected ?? null,
          limit: args.limit ?? null,
          page: args.page ?? null,
          req: context.req as SellerOrdersRequest,
        })
      },
      type: new graphQL.GraphQLNonNull(sellerOrderProductsPageType),
    },
  }
}

export const sellerOrderGraphQLMutations: GraphQLExtension = (graphQL: GraphQLFactory, context) => {
  const productField = getExistingField({
    fields: context.Query.fields,
    name: 'Product',
  })
  const shippingAddressType = buildShippingAddressType(graphQL)

  const paymentProofType = new graphQL.GraphQLObjectType({
    fields: {
      chain: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      fulfilled: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
      rejected: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
      id: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      transactionHash: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
    },
    name: 'SellerOrderProductPaymentProofUpdate',
  })

  const sellerOrderProductTypeResult = new graphQL.GraphQLObjectType({
    fields: {
      chainId: { type: graphQL.GraphQLInt },
      chain: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      fulfilled: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
      rejected: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
      },
      orderCreatedAt: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      id: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      orderId: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      orderStatus: {
        type: graphQL.GraphQLString,
      },
      payerAddress: {
        type: graphQL.GraphQLString,
      },
      paymentProof: {
        type: new graphQL.GraphQLNonNull(paymentProofType),
      },
      paymentProofId: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      product: {
        type: productField.type,
      },
      productId: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
      quantity: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLInt),
      },
      shippingAddress: {
        type: shippingAddressType,
      },
      transactionHash: {
        type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
      },
    },
    name: 'SellerOrderProductMutationResult',
  })

  return {
    updateSellerOrderProductFulfilled: {
      args: {
        fulfilled: {
          type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
        },
        orderId: {
          type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
        },
        paymentProofId: {
          type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
        },
      },
      resolve: async (
        _source: unknown,
        args: UpdateSellerOrderProductFulfilledArgs,
        context: GraphQLContext,
      ) => {
        requireAuthorizedUser({
          graphQL,
          req: context.req,
        })

        return updateSellerOrderProductFulfilled({
          fulfilled: args.fulfilled,
          orderId: args.orderId,
          paymentProofId: args.paymentProofId,
          req: context.req as SellerOrdersRequest,
        })
      },
      type: new graphQL.GraphQLNonNull(sellerOrderProductTypeResult),
    },
    updateSellerOrderProductRejected: {
      args: {
        orderId: {
          type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
        },
        paymentProofId: {
          type: new graphQL.GraphQLNonNull(graphQL.GraphQLString),
        },
        rejected: {
          type: new graphQL.GraphQLNonNull(graphQL.GraphQLBoolean),
        },
      },
      resolve: async (
        _source: unknown,
        args: UpdateSellerOrderProductRejectedArgs,
        context: GraphQLContext,
      ) => {
        requireAuthorizedUser({
          graphQL,
          req: context.req,
        })

        return updateSellerOrderProductRejected({
          orderId: args.orderId,
          paymentProofId: args.paymentProofId,
          rejected: args.rejected,
          req: context.req as SellerOrdersRequest,
        })
      },
      type: new graphQL.GraphQLNonNull(sellerOrderProductTypeResult),
    },
  }
}
