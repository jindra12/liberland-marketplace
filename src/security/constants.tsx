export const CLIENT_REQUESTS_PER_MINUTE = 120
/** One IPv6 site (/48) holds 65,536 client networks (/64). For IPv4 the client limit is reached first. */
export const NETWORK_REQUESTS_PER_MINUTE = 600
/** Shared by all callers of one feature, so a flood of one feature leaves the others alone. */
export const GLOBAL_REQUESTS_PER_MINUTE = 1200
/** Once a feature's shared budget is used up, each network may still take this many requests from the feature's reserve. */
export const RESERVED_NETWORK_REQUESTS_PER_MINUTE = 30
export const RESERVED_REQUESTS_PER_MINUTE = 2400
export const CLIENT_RAG_SEARCHES_PER_HOUR = 40
/** All accounts and clients of one network together, so more accounts do not bring more searches. */
export const NETWORK_RAG_SEARCHES_PER_HOUR = 150
/** Of all callers together, the reserve included. Every search costs a model call. */
export const GLOBAL_RAG_SEARCHES_PER_HOUR = 400
/** Kept back for when the rest is used up; each network may then still take a few searches. */
export const RESERVED_RAG_SEARCHES_PER_HOUR = 100
export const RESERVED_NETWORK_RAG_SEARCHES_PER_HOUR = 10
export const MCP_MAX_REQUEST_BYTES = 256 * 1024
/** The MCP SDK refuses a longer batch. */
export const MCP_MAX_BATCH_MESSAGES = 100
export const MCP_MAX_TOOL_INPUT_ELEMENTS = 2000
export const PUBLIC_FETCH_TIMEOUT_MS = 15_000
export const PUBLIC_FETCH_MAX_BYTES = 2 * 1024 * 1024
export const PUBLIC_IMAGE_MAX_BYTES = 10 * 1024 * 1024
/** Downloads and image uploads that callers may have in progress; each one holds its whole file in memory. */
export const PUBLIC_TRANSFER_LIMIT = { running: 8, runningPerCaller: 4, waitingPerCaller: 100 }
export const PUBLIC_TRANSFER_RETRY_SECONDS = 15
export const MEDIA_UPLOADS_PER_HOUR = 300
export const SHARED_LINKS_PER_HOUR = 100
export const MARKETPLACE_ACCESS_SCOPE = 'marketplace:access'
export const CART_SECRET_HEADER = 'x-cart-secret'
/** Headers in which the trusted proxy names the client's network address. */
export const CLIENT_ADDRESS_HEADERS = ['x-real-ip', 'x-vercel-forwarded-for']
/** Shared key of requests that carry no valid client address. */
export const UNIDENTIFIED_CLIENT_KEY = 'unidentified-client'
/** Legacy BSON-keyed tribes resolved per relationship batch; IDs past the cap stay unresolved. */
export const LEGACY_IDENTITY_BATCH_LIMIT = 100
/** How long the newest stored legacy tribe ObjectId is reused before it is read again. */
export const LEGACY_IDENTITY_CUTOFF_TTL_MS = 60_000
export const OAUTH_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  MARKETPLACE_ACCESS_SCOPE,
]
