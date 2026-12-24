/** Lines one cart or order can hold. The same product twice belongs on one line with a higher quantity. */
export const MAX_ORDER_ITEMS = 100
/** Highest quantity of one item. Even a full order then stays within the integers GraphQL can return. */
export const MAX_ORDER_ITEM_QUANTITY = 1_000_000
/** Parameter and value rows one cart or order can hold across all of its lines. */
export const MAX_ORDER_ITEM_OPTION_ROWS = 5000
/** Units of a product that one order adds to its purchase count, whatever quantity was ordered. */
export const MAX_COUNTED_UNITS_PER_ORDER = 10
/**
 * Carts and orders one account, or one network address without an account, can create per hour. Agents that
 * reach the backend through the marketplace's MCP gateway share its address, so there is room for many of them.
 */
export const CARTS_PER_HOUR = 600
export const ORDERS_PER_HOUR = 300
