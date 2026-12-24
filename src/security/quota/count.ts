import { type RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible'

/** Count one use and report the total, for callers that change course past a limit instead of refusing. */
export const countUse = async (
  limiter: RateLimiterMemory,
  key: string,
): Promise<RateLimiterRes> => {
  try {
    return await limiter.consume(key)
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      return error
    }
    throw error
  }
}
