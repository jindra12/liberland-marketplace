import lodash from 'lodash'
import type { SupportedChain } from './types'
import { getPayloadInstance } from './payload'
import { normalizeTransactionHash } from './utils'

type HasHashBeenUsedInput = {
  chain: SupportedChain
  orderId?: string
  transactionHash: string
}

export const hasHashBeenUsed = async ({
  chain,
  orderId,
  transactionHash,
}: HasHashBeenUsedInput): Promise<boolean> => {
  const payload = await getPayloadInstance()
  const hash = normalizeTransactionHash(chain, transactionHash)
  // Match chain and hash in the same proof row. An unverified claim is not a reservation.
  // Use the Mongoose model so configured identifier types are cast by the adapter.
  const existing = await payload.db.collections.orders.exists({
    ...(orderId ? { _id: { $ne: orderId } } : {}),
    status: 'completed',
    paymentProofs: {
      $elemMatch: {
        chain,
        // Older rows can hold another spelling of the same hash.
        transactionHash:
          chain === 'solana'
            ? hash
            : new RegExp(`^\\s*(0x)?${lodash.escapeRegExp(hash.replace(/^0x/, ''))}\\s*$`, 'i'),
      },
    },
  })

  return Boolean(existing)
}
