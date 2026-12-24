/** The website asks for at most 100 records at a time. Larger requests get this many and the usual paging fields. */
export const PUBLIC_READ_MAX_LIMIT = 300
/** Payload fills in 2 levels of related records unless asked otherwise. */
export const PUBLIC_READ_MAX_DEPTH = 4
/** REST requests per client address; the website's servers share a few addresses. */
export const REST_REQUESTS_PER_MINUTE = 1200
