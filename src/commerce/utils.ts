import { APIError } from 'payload'

import { MAX_ORDER_ITEM_OPTION_ROWS, MAX_ORDER_ITEMS } from './constants'
import type { OrderItemOptionsInput } from './types'

const countOptionRows = (items: OrderItemOptionsInput[]): number =>
  items.reduce((itemRows, item) => {
    const parameters = Array.isArray(item?.parameters) ? item.parameters : []
    return parameters.reduce(
      (rows, parameter) => rows + (Array.isArray(parameter?.values) ? parameter.values.length : 0),
      itemRows + parameters.length,
    )
  }, 0)

/** Keep a cart or order small enough to validate and price in one request. */
export const assertOrderItemLimits = (items: OrderItemOptionsInput[]): void => {
  if (items.length > MAX_ORDER_ITEMS) {
    throw new APIError(
      `A cart or order can hold up to ${MAX_ORDER_ITEMS} items. Raise the quantity of an item instead of repeating it, or split the purchase into several orders.`,
      400,
      { maxItems: MAX_ORDER_ITEMS },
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
