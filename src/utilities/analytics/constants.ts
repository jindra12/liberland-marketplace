/**
 * Analytics one account or address may store in an hour. A page view brings about ten small events and the website's
 * server reports every agent search from a few addresses, so this is far above both. Large events count several times.
 */
export const ANALYTICS_POINTS_PER_HOUR = 12_000
export const ANALYTICS_BYTES_PER_POINT = 2048
/** Characters kept of each request header stored with an event. */
export const ANALYTICS_HEADER_MAX_LENGTH = 1024

/** Events are deleted this long after they happen, which keeps a full year and its comparison with the last one. */
export const ANALYTICS_RETENTION_MS = 400 * 24 * 60 * 60 * 1000
