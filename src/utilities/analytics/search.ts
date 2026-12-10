import { z } from 'zod'

/** Every search, from the website, the agent gateway or the public API, is stored as one analytics event of this type. */
export const SEARCH_EVENT_TYPE = 'search'

export const SEARCH_EVENT_SOURCES = ['web', 'mcp', 'api', 'a2a'] as const

export const SEARCH_QUERY_MAX_LENGTH = 200

const optionalLabelSchema = z.string().trim().min(1).max(200).optional()

export const searchEventMetadataSchema = z.looseObject({
  entity: optionalLabelSchema,
  query: z.string().trim().min(1).max(SEARCH_QUERY_MAX_LENGTH),
  resultCount: z.number().int().min(0).max(1_000_000),
  source: z.enum(SEARCH_EVENT_SOURCES),
  tool: optionalLabelSchema,
  tribe: optionalLabelSchema,
})

export type SearchEventMetadata = z.output<typeof searchEventMetadataSchema>

/** Groups spellings of one search together: "Coffee  Shop" and "coffee shop" count as the same demand. */
export const normalizeSearchKey = (query: string) =>
  query.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
