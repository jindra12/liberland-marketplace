type OrderItemParameterInput = { values?: Array<object | null | undefined> | null }

export type OrderItemOptionsInput =
  | { parameters?: Array<OrderItemParameterInput | null | undefined> | null }
  | null
  | undefined
