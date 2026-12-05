/** Connection hops a tribe homepage follows: 1 = the tribe's own connected tribes, 2 adds theirs, and so on. */
export const TRIBE_NETWORK_MAX_DISTANCE = 1

/** Most tribes one tribe homepage may rank content from. */
export const TRIBE_NETWORK_MAX_SIZE = 100

export const TRIBE_FEED_DEFAULT_LIMIT = 20
export const TRIBE_FEED_MAX_LIMIT = 50

/** Every page is ranked from the top, so deep pages are refused instead of scanning ever more documents. */
export const TRIBE_FEED_MAX_WINDOW = 500

/** Each hop away from the tribe keeps this share of the bonus. */
export const TRIBE_DISTANCE_BONUS_DECAY = 0.5

/**
 * Bonus for content from the tribe itself, in units of the score it is added to.
 * One hot-score point is one doubling of likes or one day of freshness.
 */
export const TRIBE_DISTANCE_BONUS = {
  contentRankScore: 3,
  hotScore: 2,
} as const
