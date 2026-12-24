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
export const RAG_EMBEDDING_KEY_PREFIX = 'rag:embedding:v1:'
export const RAG_EMBEDDING_DELETE_BATCH_SIZE = 50
/** Characters read from a record's description, and again from its other fields. */
export const RAG_RECORD_PART_MAX_LENGTH = 12_000
/**
 * Fields left out of the indexed text: either the text already holds them, or they change without the listing being
 * edited (counters, scores, dates, computed prices and calendars), which would embed the listing anew every time.
 */
export const RAG_IGNORED_FIELDS = [
  'id',
  'title',
  'name',
  'description',
  'meta',
  'createdAt',
  'updatedAt',
  'operationalUpdatedAt',
  'publicationNotifiedAt',
  'completenessScore',
  'contentRankScore',
  'hotScore',
  'likeCount',
  'lastLikeAt',
  'subscriberCount',
  'purchaseCount',
  'itemCount',
  'hasLiked',
  'isSubscribed',
  'priceInETH',
  'priceInSOL',
  'priceInTRX',
  'availableNights',
  'blockedNights',
  'calendarImports',
  'inventoryApplications',
  'purchaseApplications',
  'image',
  'heroImage',
  'gallery',
  '_status',
]
