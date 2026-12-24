export type QuerySize = {
  depth: number
  /** Fields with every fragment written out. */
  fields: number
  /** Fields of the operation itself with every fragment written out. */
  rootFields: number
}

export type PreparedGraphQLRequest =
  | { refusal: Response }
  | { refusal?: undefined; request: Request; rootFields: number }
