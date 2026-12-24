export const RATE_OBSERVATION_WINDOW_MS = 30 * 60 * 1000
export const RATE_OBSERVATION_INTERVAL_MS = 5 * 60 * 1000
export const RATE_OBSERVATION_MAX_GAP_MS = 10 * 60 * 1000
export const RATE_OBSERVATION_MIN_SAMPLES = 4
export const RATE_OBSERVATION_MAX_AGE_MS = 15 * 60 * 1000
export const RATE_MAX_DEVIATION = 0.2
/** How long orders reuse the outcome of a refresh that left their chain without a rate. */
export const ORDER_RATE_REFRESH_COOLDOWN_MS = 60 * 1000
export const CRYPTO_RATE_CACHE_KEY = 'crypto:pool-rates:v2'
