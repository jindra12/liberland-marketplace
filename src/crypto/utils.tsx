import { APIError } from 'payload'
import { TRANSACTION_HASH_FORMATS } from './constants'
import type { SupportedChain } from './types'

/**
 * The one spelling of a transaction hash that is stored, compared and claimed.
 * Hexadecimal chains ignore case, spacing and the 0x prefix. Base58 signatures are case-sensitive.
 */
export const normalizeTransactionHash = (chain: SupportedChain, hash: string): string => {
  const compact = hash.replace(/\s/g, '')
  if (chain === 'solana') {
    return compact
  }
  const digits = compact.toLowerCase().replace(/^0x/, '')
  return chain === 'ethereum' ? `0x${digits}` : digits
}

/** Accepts any usual spelling of a new proof's hash and returns the one to store. */
export const parseTransactionHash = (chain: SupportedChain, hash: string): string => {
  const normalized = normalizeTransactionHash(chain, hash)
  if (!TRANSACTION_HASH_FORMATS[chain].pattern.test(normalized)) {
    throw new APIError(TRANSACTION_HASH_FORMATS[chain].hint, 400)
  }
  return normalized
}
