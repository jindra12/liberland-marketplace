import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { claimTokenSchema } from './schema'
import type { ClaimToken } from './types'

const deriveKey = (secret: string): Buffer =>
  createHash('sha256').update(`company-listing-claim:${secret}`).digest()

const sign = (body: string, secret: string): Buffer =>
  createHmac('sha256', deriveKey(secret)).update(body).digest()

/** A claim link carries who asked, for which company, from which owner and to which address; it is signed, not secret. */
export const signClaimToken = (claim: ClaimToken, secret: string): string => {
  const body = Buffer.from(JSON.stringify(claim), 'utf8').toString('base64url')
  return `${body}.${sign(body, secret).toString('base64url')}`
}

export const readClaimToken = (token: string, secret: string, now = Date.now()): ClaimToken | null => {
  const [body, signature, extra] = token.split('.')
  if (!body || !signature || extra !== undefined) {
    return null
  }
  const expected = sign(body, secret)
  const given = Buffer.from(signature, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null
  }
  try {
    const parsed = claimTokenSchema.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
    return parsed.success && parsed.data.expiresAt > now ? parsed.data : null
  } catch {
    return null
  }
}
