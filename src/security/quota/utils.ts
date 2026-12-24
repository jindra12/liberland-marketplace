import { APIError, type PayloadRequest } from 'payload'
import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible'

import { getClientKey } from '@/security/utils'
import type { ActionQuota } from './types'

type Requester = Pick<PayloadRequest, 'headers' | 'user'>

/** Signed-in callers are counted per account, everyone else per network address. */
export const getRequesterKey = (req: Requester): string =>
  req.user ? `user:${req.user.id}` : `client:${getClientKey(req.headers)}`

/** Build a guard that rejects with 429 once one caller has used up the action's quota. Admins are exempt. */
export const createActionQuota = (quota: ActionQuota) => {
  const limiter = new RateLimiterMemory({
    keyPrefix: quota.action,
    points: quota.points,
    duration: quota.durationSeconds,
  })

  return async (req: Requester, points = 1): Promise<void> => {
    if (req.user?.role?.includes('admin')) {
      return
    }
    try {
      await limiter.consume(getRequesterKey(req), points)
    } catch (error) {
      if (error instanceof RateLimiterRes) {
        const retryAfter = Math.max(1, Math.ceil(error.msBeforeNext / 1000))
        throw new APIError(
          `Too many requests. Please retry in ${retryAfter} seconds.`,
          429,
          { retryAfter },
          true,
        )
      }
      throw error
    }
  }
}
