export const PAYMENT_QUOTE_VALIDITY_MS = 60 * 60 * 1000

/** One transfer pays for a product. The rest is room for corrected or repeated submissions. */
export const PAYMENT_PROOFS_PER_PRODUCT = 20

/** What a payment proof must hold after normalizeTransactionHash, per chain. */
export const TRANSACTION_HASH_FORMATS = {
  ethereum: {
    pattern: /^0x[0-9a-f]{64}$/,
    hint: 'Send the full Ethereum transaction hash: 0x followed by 64 hexadecimal characters.',
  },
  solana: {
    pattern: /^[1-9A-HJ-NP-Za-km-z]{64,88}$/,
    hint: 'Send the full Solana transaction signature in base58, 64 to 88 characters long.',
  },
  tron: {
    pattern: /^[0-9a-f]{64}$/,
    hint: 'Send the full TRON transaction ID: 64 hexadecimal characters.',
  },
} as const
