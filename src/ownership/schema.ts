import { z } from 'zod'
import { COMPANY_CHILD_COLLECTIONS } from './constants'

/** Durable snapshot: retries must finish the same destination and the same listings. */
export const pendingTransferSchema = z.object({
  previousOwnerID: z.string().nullable(),
  newOwnerID: z.string(),
  children: z.array(
    z.object({
      collection: z.enum(COMPANY_CHILD_COLLECTIONS),
      ids: z.array(z.string()),
    }),
  ),
})
