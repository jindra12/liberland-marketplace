/** The marketplace's own largest query has 384 tokens, 328 fields, 4 root fields and 11 levels. */
export const GRAPHQL_MAX_TOKENS = 5000
export const GRAPHQL_MAX_FIELDS = 5000
export const GRAPHQL_MAX_ROOT_FIELDS = 40
/** Standard introspection queries nest 15 levels deep. */
export const GRAPHQL_MAX_DEPTH = 20
export const GRAPHQL_MAX_REQUEST_BYTES = 4 * 1024 * 1024
/**
 * Root fields per client address that are not answered from the cache. The website's servers share a few addresses, so
 * this is several times what one backend process can answer.
 */
export const GRAPHQL_ROOT_FIELDS_PER_MINUTE = 2400
