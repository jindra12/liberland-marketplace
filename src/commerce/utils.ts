import { APIError, type PayloadRequest } from 'payload'

import { resolveProductIDsForItems } from '@/crypto/recipient'
import type { Order } from '@/payload-types'
import { toStringID } from '@/utilities/toStringID'
import {
  MAX_ORDER_ITEM_OPTION_ROWS,
  MAX_ORDER_ITEM_QUANTITY,
  MAX_ORDER_ITEMS,
} from './constants'
import type { OrderItemOptionsInput } from './types'

const countOptionRows = (items: OrderItemOptionsInput[]): number =>
  items.reduce((itemRows, item) => {
    const parameters = Array.isArray(item?.parameters) ? item.parameters : []
    return parameters.reduce(
      (rows, parameter) => rows + (Array.isArray(parameter?.values) ? parameter.values.length : 0),
      itemRows + parameters.length,
    )
  }, 0)

const getOrderedProductID = async (
  item: NonNullable<Order['items']>[number],
  req: PayloadRequest,
): Promise<string> => {
  const productID = toStringID(item.product)
  if (productID) {
    return productID
  }
  const [variantProductID] = await resolveProductIDsForItems({
    items: [item],
    payload: req.payload,
    req,
  })
  return variantProductID
}

/**
 * The products an order was placed for and the quantity of each, as recorded when it was created. What
 * happened to a product or variant since then makes no difference.
 */
export const getOrderedProducts = async (
  order: Pick<Order, 'items' | 'paymentTargets'>,
  req: PayloadRequest,
): Promise<Map<string, number>> => {
  if (order.paymentTargets?.length) {
    return new Map(order.paymentTargets.map((target) => [target.productID, target.quantity]))
  }
  const lines = await Promise.all(
    (order.items ?? []).map(async (item) => ({
      productID: await getOrderedProductID(item, req),
      quantity: item.quantity,
    })),
  )
  return lines.reduce(
    (totals, line) => totals.set(line.productID, (totals.get(line.productID) ?? 0) + line.quantity),
    new Map<string, number>(),
  )
}

/** Keep a cart or order small enough to validate and price in one request. */
export const assertOrderItemLimits = (items: OrderItemOptionsInput[]): void => {
  if (items.length > MAX_ORDER_ITEMS) {
    throw new APIError(
      `A cart or order can hold up to ${MAX_ORDER_ITEMS} items. Raise the quantity of an item instead of repeating it, or split the purchase into several orders.`,
      400,
      { maxItems: MAX_ORDER_ITEMS },
    )
  }

  if (items.some((item) => Number(item?.quantity) > MAX_ORDER_ITEM_QUANTITY)) {
    throw new APIError(
      `An item can have a quantity of up to ${MAX_ORDER_ITEM_QUANTITY}. Split a larger purchase into several orders.`,
      400,
      { maxQuantity: MAX_ORDER_ITEM_QUANTITY },
    )
  }

  if (countOptionRows(items) > MAX_ORDER_ITEM_OPTION_ROWS) {
    throw new APIError(
      `The items of a cart or order can hold up to ${MAX_ORDER_ITEM_OPTION_ROWS} parameter values in total. Send only the selected value of each parameter.`,
      400,
      { maxParameterValues: MAX_ORDER_ITEM_OPTION_ROWS },
    )
  }
}
