export const RAG_COLLECTIONS = ['jobs', 'companies', 'identities', 'products', 'startups', 'posts'] as const

export type RagCollection = (typeof RAG_COLLECTIONS)[number]

export const RAG_INDEX_TTL_MS = 10 * 60 * 1000
export const RAG_INDEX_MAX_STALE_MS = RAG_INDEX_TTL_MS * 2
export const RAG_BUILD_RETRY_DELAY_MS = 30_000
export const RAG_DEFAULT_LIMIT = 8
export const RAG_MAX_LIMIT = 20
export const RAG_QUERY_MAX_LENGTH = 600
/** All a caller learns when the index or the model fails; the cause is logged on the server. */
export const RAG_UNAVAILABLE_MESSAGE =
  'AI search is temporarily unavailable. Retry later, or use the ordinary search.'
