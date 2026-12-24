import { APIError, type CollectionAfterChangeHook, type PayloadRequest } from 'payload'
import type { Order } from '@/payload-types'
import { MAX_COUNTED_UNITS_PER_ORDER } from '@/commerce/constants'
import { getOrderedProducts } from '@/commerce/utils'
import { toStringID } from '@/utilities/toStringID'
import { updateAtomically } from '@/utilities/atomicUpdates/utils'
import { calculateContentRankScore } from './computeContentRanking'

const countPurchase = async ({
  buyerID,
  orderID,
  productID,
  quantity,
  req,
}: {
  buyerID: string | null
  orderID: string
  productID: string
  quantity: number
  req: PayloadRequest
}): Promise<void> => {
  try {
    await updateAtomically({
      collection: 'products',
      id: productID,
      req,
      update: (product) => {
        if (product.purchaseApplications?.includes(orderID)) {
          return null
        }
        // The count tells buyers how popular a product is with others, so a seller's own order adds nothing.
        if (buyerID && buyerID === toStringID(product.createdBy)) {
          return null
        }
        const total =
          (product.purchaseCount || 0) + Math.min(quantity, MAX_COUNTED_UNITS_PER_ORDER)
        if (!Number.isSafeInteger(total)) {
          throw new APIError('Purchase count is too large.', 409)
        }
        return {
          purchaseCount: total,
          contentRankScore: calculateContentRankScore({ ...product, purchaseCount: total }),
          purchaseApplications: [...(product.purchaseApplications || []), orderID],
        }
      },
    })
  } catch (error) {
    // A product deleted since the order was placed has no counter left to raise.
    if (!(error instanceof APIError && error.status === 404)) {
      throw error
    }
  }
}

/** Receipts live with each increment, so retries recover a partially applied order. */
export const applyOrderPurchaseCounts = async (
  orderID: string,
  req: PayloadRequest,
  previousStatus?: Order['status'],
) => {
  const order = await req.payload.db.findOne<Order>({
    collection: 'orders',
    where: { id: { equals: orderID } },
    req,
  })
  if (!order || order.status !== 'completed' || order.purchaseCountAppliedAt) {
    return
  }
  if (previousStatus === 'completed' && !order.purchaseCountStartedAt) {
    return
  }
  const quantities = await getOrderedProducts(order, req)
  const buyerID = toStringID(order.customer)
  await updateAtomically({
    collection: 'orders',
    id: orderID,
    req,
    update: (current) =>
      current.purchaseCountStartedAt ? null : { purchaseCountStartedAt: new Date().toISOString() },
  })
  await Array.from(quantities).reduce(async (previous, [id, quantity]) => {
    await previous
    await countPurchase({ buyerID, orderID, productID: id, quantity, req })
  }, Promise.resolve())
  await updateAtomically({
    collection: 'orders',
    id: orderID,
    req,
    update: (current) =>
      current.purchaseCountAppliedAt ? null : { purchaseCountAppliedAt: new Date().toISOString() },
  })
}

export const updateProductPurchaseCountAfterOrderValidation: CollectionAfterChangeHook<
  Order
> = async ({ doc, previousDoc, req }) => {
  if (doc.status === 'completed') {
    await applyOrderPurchaseCounts(doc.id, req, previousDoc?.status)
  }
  return doc
}
