export const MCP_ENTITIES = [
  'companies', 'products', 'jobs', 'ventures', 'identities', 'posts', 'comments',
  'orders', 'carts', 'users', 'media', 'syndications', 'reports',
  'information-requests', 'notification-subscriptions', 'subscribers',
] as const

export type McpEntity = (typeof MCP_ENTITIES)[number]
export type McpJsonValue = string | number | boolean | null | McpJsonValue[] | { [key: string]: McpJsonValue }
export type McpJsonObject = { [key: string]: McpJsonValue }
export type McpGraphQLResult = { data?: Record<string, McpJsonValue | undefined>; errors?: Array<{ message?: string }> }

export type McpMediaImageType = { format: string; extension: string; mimeType: string }
export type McpUploadMediaInput = {
  sourceUrl?: string
  base64?: string
  filename?: string
  mimeType?: string
  alt?: string
}
export type McpMediaSource = { data: Buffer; name: string }
export type McpUploadedMedia = {
  id: string
  url: string | null
  filename: string | null
  mimeType: string | null
  filesize: number | null
  width: number | null
  height: number | null
  alt: string | null
}
