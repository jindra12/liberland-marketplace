import { describe, expect, it, vi } from 'vitest'

import {
  MAX_ORDER_ITEM_OPTION_ROWS,
  MAX_ORDER_ITEM_QUANTITY,
  MAX_ORDER_ITEMS,
} from '@/commerce/constants'
import { assertOrderItemLimits } from '@/commerce/utils'
import { validateItemParametersOnChange } from '@/hooks/validateItemParameters'

const createReq = () => ({
  payload: {
    findByID: vi.fn(async ({ collection }: { collection: 'products' | 'variants' }) =>
      collection === 'variants' ? { product: 'product' } : { parameters: [] },
    ),
  },
})

describe('Order item limits', () => {
  it('refuses more items than one order can hold before looking any of them up', async () => {
    const req = createReq()
    const items = Array.from({ length: MAX_ORDER_ITEMS + 1 }, () => ({ product: 'product' }))
    await expect(
      validateItemParametersOnChange({ data: { items }, operation: 'create', req }),
    ).rejects.toMatchObject({ status: 400, data: { maxItems: MAX_ORDER_ITEMS } })
    expect(req.payload.findByID).not.toHaveBeenCalled()
  })

  it('reads a product or variant once, however many items refer to it', async () => {
    const req = createReq()
    const items = Array.from({ length: MAX_ORDER_ITEMS }, (_, index) =>
      index % 2 === 0 ? { product: 'product' } : { variant: 'variant' },
    )
    await expect(
      validateItemParametersOnChange({ data: { items }, operation: 'create', req }),
    ).resolves.toEqual({ items })
    expect(req.payload.findByID).toHaveBeenCalledTimes(2)
  })

  it('refuses more parameter values than a real selection needs', () => {
    const values = Array.from({ length: MAX_ORDER_ITEM_OPTION_ROWS }, () => ({ key: 'S' }))
    expect(() => assertOrderItemLimits([{ parameters: [{ values }] }])).toThrow(
      /only the selected value/,
    )
    expect(() =>
      assertOrderItemLimits([{ parameters: [{ values: values.slice(1) }] }]),
    ).not.toThrow()
  })

  it('refuses a quantity above the limit of one item', () => {
    expect(() => assertOrderItemLimits([{ quantity: MAX_ORDER_ITEM_QUANTITY + 1 }])).toThrow(
      /quantity of up to/,
    )
    expect(() => assertOrderItemLimits([{ quantity: MAX_ORDER_ITEM_QUANTITY }])).not.toThrow()
  })
})
