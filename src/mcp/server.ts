import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { MCP_MAX_TOOL_INPUT_ELEMENTS, PUBLIC_IMAGE_MAX_BYTES } from '@/security/constants'
import { getEntityCatalog, getEntityDefinition, getEntitySchema } from './catalog'
import { executeGraphQL, getGraphQLArgumentType, hasGraphQLField } from './graphql'
import {
  addCartItemForMcp,
  clearCartForMcp,
  getCartForMcp,
  removeCartItemForMcp,
  setCartItemQuantityForMcp,
} from './cart'
import { getPayloadEntitySchema } from './schema'
import { uploadMediaForMcp } from './media'
import { MCP_MEDIA_BASE64_MAX_LENGTH, MCP_MEDIA_SOURCE_URL_MAX_LENGTH } from './constants'
import {
  AI_REPOST_DESCRIPTION_MAX_LENGTH,
  AI_REPOST_TITLE_MAX_LENGTH,
  MANUAL_AI_REPOST_DEFAULT_MAX_AGE_DAYS,
  MANUAL_AI_REPOST_MAX_AGE_DAYS_LIMIT,
  MANUAL_AI_REPOST_MAX_ITEMS,
  MANUAL_AI_REPOST_URL_MAX_LENGTH,
} from '@/ai/reposts/constants'
import { TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'
import { CALENDAR_DAY_PATTERN, SEARCH_RADIUS_MAX_KM } from '@/listings/constants'
import { stayNights } from '@/listings/calendar'
import type { ListingDateRange, ListingStay, SearchCircle } from '@/listings/types'
import { listingDateRangeBounds, searchCirclePolygon } from '@/listings/utils'
import {
  createPost,
  createReply,
  deleteComment,
  deleteShippingAddress,
  getWalletCapabilities,
  listSellerOrders,
  listShippingAddresses,
  preparePayment,
  publishAiReposts,
  saveShippingAddress,
  transferCompany,
  unsubscribe,
  updateComment,
  updatePost,
  updateSellerOrderProductFulfilled,
  updateSellerOrderProductRejected,
  updateShippingAddress,
} from './actions'
import { MCP_ENTITIES, type McpEntity, type McpJsonObject, type McpJsonValue } from './types'

const entitySchema = z.enum(MCP_ENTITIES)
const jsonObjectSchema = z.record(z.string(), z.json())
const DISCOVERY_INSTRUCTIONS =
  'This is one independent syndicated Nswap marketplace backend. Nswap is a gateway over multiple such backends; each backend owns its own users, entities, permissions, carts, orders, and GraphQL schema. Its listed syndication directory is read-only discovery data: return published syndicated server URLs through list_syndicated_servers, but do not add, remove, or mutate directory entries through MCP. The gateway maintains a separate per-user active session cache and may call this tool on every reachable backend to build a unique network directory. Read operations can be aggregated across backends, while writes, carts, payments, comments, posts, and fulfillment must be sent to the backend that owns the data. Before using another operation, call describe_backend and then describe_entity_schema for the relevant entity. Do not invent entity names, fields, filters, URLs, or mutation shapes.'

const result = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
})

/** Products whose expiresAt is unset (never expires) or not before the moment. */
const notExpiredBy = (moment: string): McpJsonObject => ({
  OR: [{ expiresAt: { exists: false } }, { expiresAt: { greater_than_equal: moment } }],
})

/** Rents and events current on some day of the range: see listingDateRangeBounds. */
const dateRangeFilters = (dateRange: ListingDateRange): McpJsonObject[] => {
  const bounds = listingDateRangeBounds(dateRange)
  return [
    ...(bounds.expiresFrom ? [notExpiredBy(bounds.expiresFrom)] : []),
    ...(bounds.startsBy
      ? [{ OR: [{ startsAt: { exists: false } }, { startsAt: { less_than_equal: bounds.startsBy } }] }]
      : []),
    ...(bounds.weekdays
      ? [{ OR: [{ recurrence: { not_equals: 'weekly' } }, { repeatDays: { in: bounds.weekdays } }] }]
      : []),
  ]
}

/**
 * Rents and events that have expired are left out of product lists, as on the marketplace itself; `near` keeps the
 * products whose map position lies within the circle, `dateRange` those current on some day of the range, and `stay`
 * the rents free every night from check-in to check-out.
 */
const withListingFilters = ({
  dateRange,
  entity,
  includeExpired,
  near,
  stay,
  where,
}: {
  dateRange?: ListingDateRange
  entity: McpEntity
  includeExpired?: boolean
  near?: SearchCircle
  stay?: ListingStay
  where?: McpJsonObject
}): McpJsonObject | undefined => {
  if (entity !== 'products') {
    return where
  }
  const polygon = near ? searchCirclePolygon(near) : null
  const filters: McpJsonObject[] = [
    ...(where ? [where] : []),
    ...(includeExpired ? [] : [notExpiredBy(new Date().toISOString())]),
    ...(polygon ? [{ locationPoint: { within: { type: polygon.type, coordinates: polygon.coordinates } } }] : []),
    ...(dateRange ? dateRangeFilters(dateRange) : []),
    ...(stay ? [{ availableNights: { all: stayNights(stay) } }] : []),
  ]
  return filters.length > 0 ? { AND: filters } : undefined
}

const executeEntityQuery = async ({
  authorization,
  dateRange,
  entity,
  id,
  includeExpired,
  limit,
  near,
  page,
  stay,
  where,
}: {
  authorization?: string
  dateRange?: ListingDateRange
  entity: McpEntity
  id?: string
  includeExpired?: boolean
  limit?: number
  near?: SearchCircle
  page?: number
  stay?: ListingStay
  where?: McpJsonObject
}) => {
  const definition = getEntityDefinition(entity)

  if (id) {
    const data = await executeGraphQL({
      authorization,
      query: `query Get${definition.item}($id: String!) { ${definition.item}(id: $id) { ${definition.selection} } }`,
      variables: { id },
    })
    return data[definition.item]
  }

  const whereType = await getGraphQLArgumentType({
    operation: 'query',
    field: definition.root,
    argument: 'where',
  })
  const listWhere = withListingFilters({ dateRange, entity, includeExpired, near, stay, where })
  const data = await executeGraphQL({
    authorization,
    query: `query List${definition.item}s($page: Int!, $limit: Int!, $where: ${whereType}) { ${definition.root}(page: $page, limit: $limit, where: $where) { totalDocs totalPages page hasNextPage docs { ${definition.selection} } } }`,
    variables: { page: page ?? 1, limit: limit ?? 20, ...(listWhere ? { where: listWhere } : {}) },
  })
  return data[definition.root]
}

/**
 * Payload fills a missing `_status` from the latest version, so editing a published document that
 * has a newer draft would unpublish it. Without an explicit `_status`, keep the current one.
 */
const withCurrentPublicationStatus = async ({
  authorization,
  data,
  id,
  item,
}: {
  authorization?: string
  data: McpJsonObject
  id: string
  item: string
}): Promise<McpJsonObject> => {
  if ('_status' in data || !(await hasGraphQLField({ type: item, field: '_status' }))) {
    return data
  }

  const current = await executeGraphQL({
    authorization,
    query: `query Get${item}Status($id: String!) { ${item}(id: $id) { _status } }`,
    variables: { id },
  })
  const doc = current[item]

  return doc && typeof doc === 'object' && !Array.isArray(doc) && typeof doc._status === 'string'
    ? { ...data, _status: doc._status }
    : data
}

export const createBackendMcpServer = (authorization?: string): McpServer => {
  const server = new McpServer(
    { name: 'nswap-syndicated-backend', version: '1.0.0' },
    { instructions: DISCOVERY_INSTRUCTIONS, maxToolInputElements: MCP_MAX_TOOL_INPUT_ELEMENTS },
  )

  server.registerTool(
    'list_entities',
    {
      description:
        'List companies, products/services (including rents and events), jobs, ventures, identities, posts, comments, orders, carts, users, media, syndications, reports, information requests, notification subscriptions, and subscribers through GraphQL. Products include rents and events (listingType rent or event), which have a location. A rent has a calendar: availability windows (from a day until a check-out day, or for good), calendars synced from Airbnb, Booking.com or Vrbo, and upcomingAvailability; NSwap only lists rents, and url links to the external site where it is booked. An event happens once or weekly (recurrence weekly, repeatDays, optional repeatUntil), with nextStartsAt and nextEndsAt. Products whose expiresAt has passed are left out unless includeExpired is true; no expiresAt means never. Filters for products: near { longitude, latitude, radiusKm }; dateRange { from, to } as YYYY-MM-DD UTC days, both included, for anything on during those days; stay { checkIn, checkOut } as YYYY-MM-DD for rents free every night in between, up to 90 nights. E.g. entity products, where { listingType: { equals: "rent" } }, near { longitude: 18.89, latitude: 45.77, radiusKm: 25 }, stay { checkIn: "2027-01-02", checkOut: "2027-01-05" }.',
      inputSchema: {
        entity: entitySchema,
        page: z.number().int().positive().default(1),
        limit: z.number().int().positive().max(100).default(20),
        where: z.record(z.string(), z.unknown()).optional(),
        includeExpired: z.boolean().optional(),
        dateRange: z
          .object({
            from: z.string().regex(CALENDAR_DAY_PATTERN, 'Use YYYY-MM-DD.').optional(),
            to: z.string().regex(CALENDAR_DAY_PATTERN, 'Use YYYY-MM-DD.').optional(),
          })
          .optional(),
        stay: z
          .object({
            checkIn: z.string().regex(CALENDAR_DAY_PATTERN, 'Use YYYY-MM-DD.'),
            checkOut: z.string().regex(CALENDAR_DAY_PATTERN, 'Use YYYY-MM-DD.'),
          })
          .optional(),
        near: z
          .object({
            longitude: z.number().min(-180).max(180),
            latitude: z.number().min(-90).max(90),
            radiusKm: z.number().positive().max(SEARCH_RADIUS_MAX_KM),
          })
          .optional(),
      },
    },
    async (args) =>
      result(
        await executeEntityQuery({
          authorization,
          ...args,
          where: args.where as McpJsonObject | undefined,
        }),
      ),
  )

  server.registerTool(
    'search_entities',
    {
      description:
        'Search any entity by text and optional GraphQL filters. For example, products can be filtered with { priceInETH: { exists: true }, orderable: { equals: true } }, and jobs can be filtered with { company: { equals: companyId } }.',
      inputSchema: {
        entity: entitySchema,
        query: z.string().min(1).max(200),
        page: z.number().int().positive().default(1),
        limit: z.number().int().positive().max(100).default(20),
        where: z.record(z.string(), z.unknown()).optional(),
      },
    },
    async (args) => {
      const definition = getEntityDefinition(args.entity)
      const extraWhere = args.where as McpJsonObject | undefined
      const searchFilters: McpJsonValue[] = [{ title: { contains: args.query } }]
      if (extraWhere) searchFilters.push(extraWhere)
      const where: McpJsonObject = { AND: searchFilters }
      const whereType = await getGraphQLArgumentType({
        operation: 'query',
        field: 'Searches',
        argument: 'where',
      })
      const data = await executeGraphQL({
        authorization,
        query: `query SearchEntities($page: Int!, $limit: Int!, $where: ${whereType}) { Searches(page: $page, limit: $limit, where: $where) { totalDocs totalPages page hasNextPage docs { title priority doc { relationTo value { ... on ${definition.item} { ${definition.selection} } } } } } }`,
        variables: { page: args.page, limit: 100, where },
      })

      const searchResults = data.Searches

      if (!searchResults || typeof searchResults !== 'object' || Array.isArray(searchResults)) {
        return result(searchResults)
      }

      const matchingDocs = Array.isArray(searchResults.docs)
        ? searchResults.docs
            .filter((doc) => {
              if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false
              const relation = doc.doc
              return (
                relation &&
                typeof relation === 'object' &&
                !Array.isArray(relation) &&
                relation.relationTo === definition.collection
              )
            })
            .slice(0, args.limit)
        : []

      return result({
        ...searchResults,
        docs: matchingDocs,
        totalDocs: matchingDocs.length,
        totalPages: matchingDocs.length > 0 ? 1 : 0,
        hasNextPage: false,
      })
    },
  )

  server.registerTool(
    'find_related_entities',
    {
      description:
        'Find entities related to another entity. Use this for requests such as finding jobs for a company, products for a company, or ventures for an identity.',
      inputSchema: {
        entity: entitySchema,
        relatedEntity: entitySchema,
        relatedField: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/),
        relatedId: z.string().min(1),
        page: z.number().int().positive().default(1),
        limit: z.number().int().positive().max(100).default(20),
      },
    },
    async (args) =>
      result(
        await executeEntityQuery({
          authorization,
          entity: args.relatedEntity,
          page: args.page,
          limit: args.limit,
          where: { [args.relatedField]: { equals: args.relatedId } },
        }),
      ),
  )

  server.registerTool(
    'get_entity',
    {
      description: 'Retrieve one entity using the backend GraphQL API.',
      inputSchema: { entity: entitySchema, id: z.string().min(1) },
    },
    async (args) => result(await executeEntityQuery({ authorization, ...args })),
  )

  server.registerTool(
    'describe_entity_schema',
    {
      description:
        'Return the machine-readable searchable fields, filter operators, and field meanings for an entity before using list_entities, search_entities, or update_entity.',
      inputSchema: { entity: entitySchema },
    },
    async (args) =>
      result({
        entity: args.entity,
        search: getEntitySchema(args.entity),
        payload: await getPayloadEntitySchema(args.entity),
      }),
  )

  server.registerTool(
    'cart_get',
    {
      description:
        'Read one shopping cart by its secret. Keep the returned serverUrl and secret for checkout across multiple backends.',
      inputSchema: { secret: z.string().min(1) },
    },
    async (args) => result(await getCartForMcp(authorization, args.secret)),
  )

  server.registerTool(
    'cart_add_item',
    {
      description:
        'Shop by adding a product to this backend cart. Omit secret to create a new cart; retain the returned secret.',
      inputSchema: {
        secret: z.string().min(1).optional(),
        product: z.string().min(1),
        variant: z.string().min(1).optional(),
        quantity: z.number().int().positive(),
        parameters: z.array(jsonObjectSchema).optional(),
      },
    },
    async (args) => result(await addCartItemForMcp(authorization, args)),
  )

  server.registerTool(
    'cart_set_item_quantity',
    {
      description:
        'Change one cart item quantity. Use quantity zero only through cart_remove_item.',
      inputSchema: {
        secret: z.string().min(1),
        itemId: z.string().min(1),
        quantity: z.number().int().positive(),
      },
    },
    async (args) =>
      result(
        await setCartItemQuantityForMcp(authorization, args.secret, args.itemId, args.quantity),
      ),
  )

  server.registerTool(
    'cart_remove_item',
    {
      description: 'Remove one item from a shopping cart.',
      inputSchema: { secret: z.string().min(1), itemId: z.string().min(1) },
    },
    async (args) => result(await removeCartItemForMcp(authorization, args.secret, args.itemId)),
  )

  server.registerTool(
    'cart_clear',
    {
      description: 'Remove all items from a shopping cart.',
      inputSchema: { secret: z.string().min(1), confirmation: z.literal(true) },
    },
    async (args) => result(await clearCartForMcp(authorization, args.secret)),
  )

  server.registerTool(
    'create_comment',
    {
      description:
        'Create a comment as the authenticated user. The AI must show the exact text and target, and receive explicit confirmation before calling this tool.',
      inputSchema: {
        content: z.string().min(1).max(50000),
        company: z.string().min(1),
        replyPost: z.string().min(1),
        replyComment: z.string().min(1).optional(),
        confirmation: z.literal(true),
      },
    },
    async (args) => {
      const data = await executeGraphQL({
        authorization,
        query:
          'mutation CreateComment($data: MutationCommentInput!) { createComment(data: $data) { id content createdAt replyCount company { id serverURL name } replyComment { id } createdBy { id name email } } }',
        variables: {
          data: {
            content: args.content,
            company: args.company,
            replyPost: args.replyPost,
            ...(args.replyComment ? { replyComment: args.replyComment } : {}),
          },
        },
      })
      return result(data.createComment)
    },
  )

  server.registerTool(
    'wallet_capabilities',
    {
      description: 'Return the authenticated user wallets available for ETH, SOL, and TRX payment.',
      inputSchema: {},
    },
    async () => result(await getWalletCapabilities(authorization)),
  )
  server.registerTool(
    'list_syndicated_servers',
    {
      description:
        'Return the published syndicated backend URLs listed by this backend. This is read-only directory data and does not modify the gateway active session cache.',
      inputSchema: {},
    },
    async () => {
      const listing = (await executeEntityQuery({
        authorization,
        entity: 'syndications',
        page: 1,
        limit: 100,
      })) as {
        docs?: Array<{ id?: string; name?: string; url?: string; description?: string | null }>
      }
      return result({
        servers: (listing.docs ?? [])
          .filter((entry) => entry.url)
          .map((entry) => ({
            id: entry.id,
            name: entry.name,
            serverUrl: entry.url,
            description: entry.description ?? null,
          })),
      })
    },
  )
  server.registerTool(
    'prepare_payment',
    {
      description:
        'Prepare an order for payment without signing or sending a transaction. Returns normalized chains, recipients, amounts, and wallets available for each required chain.',
      inputSchema: { orderId: z.string().min(1) },
    },
    async (args) => result(await preparePayment(authorization, args.orderId)),
  )
  server.registerTool(
    'list_seller_orders',
    {
      description:
        'List product/payment rows ordered by other users for the authenticated seller, matching the Orders tab. Use fulfilled or rejected filters to find pending work; each row includes orderId and paymentProofId for status updates.',
      inputSchema: {
        fulfilled: z.boolean().optional(),
        rejected: z.boolean().optional(),
        limit: z.number().int().positive().max(100).default(20),
        page: z.number().int().positive().default(1),
      },
    },
    async (args) => result(await listSellerOrders(authorization, args)),
  )
  server.registerTool(
    'mark_seller_order_item_fulfilled',
    {
      description:
        'Mark one product/payment row from the seller Orders tab as fulfilled after it has been shipped or delivered. Requires explicit confirmation.',
      inputSchema: {
        fulfilled: z.boolean().default(true),
        orderId: z.string().min(1),
        paymentProofId: z.string().min(1),
        confirmation: z.literal(true),
      },
    },
    async (args) =>
      result(
        await updateSellerOrderProductFulfilled(authorization, {
          fulfilled: args.fulfilled,
          orderId: args.orderId,
          paymentProofId: args.paymentProofId,
        }),
      ),
  )
  server.registerTool(
    'mark_seller_order_item_rejected',
    {
      description:
        'Mark one product/payment row from the seller Orders tab as rejected. Requires explicit confirmation.',
      inputSchema: {
        rejected: z.boolean().default(true),
        orderId: z.string().min(1),
        paymentProofId: z.string().min(1),
        confirmation: z.literal(true),
      },
    },
    async (args) =>
      result(
        await updateSellerOrderProductRejected(authorization, {
          rejected: args.rejected,
          orderId: args.orderId,
          paymentProofId: args.paymentProofId,
        }),
      ),
  )
  server.registerTool(
    'list_shipping_addresses',
    {
      description:
        'List the authenticated user saved shipping addresses. Add one before checkout if none exists.',
      inputSchema: {},
    },
    async () => result(await listShippingAddresses(authorization)),
  )
  server.registerTool(
    'save_shipping_address',
    {
      description: 'Save or replace the authenticated user shipping address before checkout.',
      inputSchema: { address: jsonObjectSchema },
    },
    async (args) => result(await saveShippingAddress(authorization, args.address as McpJsonObject)),
  )
  server.registerTool(
    'update_shipping_address',
    {
      description: 'Update the authenticated user saved shipping address before checkout.',
      inputSchema: { address: jsonObjectSchema },
    },
    async (args) =>
      result(await updateShippingAddress(authorization, args.address as McpJsonObject)),
  )
  server.registerTool(
    'delete_shipping_address',
    {
      description: 'Delete the authenticated user saved shipping address.',
      inputSchema: { confirmation: z.literal(true) },
    },
    async () => result(await deleteShippingAddress(authorization)),
  )
  server.registerTool(
    'create_post',
    {
      description:
        'Create a post as the authenticated user. Requires explicit publishing confirmation.',
      inputSchema: { data: jsonObjectSchema, confirmation: z.literal(true) },
    },
    async (args) => result(await createPost(authorization, args.data as McpJsonObject)),
  )
  server.registerTool(
    'update_post',
    {
      description: 'Update a post owned by the authenticated user. Requires explicit confirmation.',
      inputSchema: { id: z.string().min(1), data: jsonObjectSchema, confirmation: z.literal(true) },
    },
    async (args) => result(await updatePost(authorization, args.id, args.data as McpJsonObject)),
  )
  server.registerTool(
    'reply_to_comment',
    {
      description: 'Reply to a comment as the authenticated user. Requires explicit confirmation.',
      inputSchema: {
        content: z.string().min(1).max(50000),
        company: z.string().min(1),
        replyPost: z.string().min(1),
        replyComment: z.string().min(1),
        confirmation: z.literal(true),
      },
    },
    async (args) =>
      result(
        await createReply(authorization, {
          content: args.content,
          company: args.company,
          replyPost: args.replyPost,
          replyComment: args.replyComment,
        }),
      ),
  )
  server.registerTool(
    'edit_comment',
    {
      description: 'Edit an owned comment. Requires explicit confirmation.',
      inputSchema: {
        id: z.string().min(1),
        content: z.string().min(1).max(50000),
        confirmation: z.literal(true),
      },
    },
    async (args) => result(await updateComment(authorization, args.id, args.content)),
  )
  server.registerTool(
    'delete_comment',
    {
      description: 'Delete an owned comment. Requires explicit confirmation.',
      inputSchema: { id: z.string().min(1), confirmation: z.literal(true) },
    },
    async (args) => result(await deleteComment(authorization, args.id)),
  )
  server.registerTool(
    'unsubscribe',
    {
      description: 'Remove an authenticated user subscription. Requires explicit confirmation.',
      inputSchema: { id: z.string().min(1), confirmation: z.literal(true) },
    },
    async (args) => result(await unsubscribe(authorization, args.id)),
  )

  server.registerTool(
    'create_entity',
    {
      description:
        'Create an entity through its generated GraphQL mutation and backend access rules.',
      inputSchema: { entity: entitySchema, data: jsonObjectSchema },
    },
    async (args) => {
      const definition = getEntityDefinition(args.entity)
      const input = await getGraphQLArgumentType({
        operation: 'mutation',
        field: `create${definition.item}`,
        argument: 'data',
      })
      const data = await executeGraphQL({
        authorization,
        query: `mutation Create${definition.item}($data: ${input}) { create${definition.item}(data: $data) { ${definition.selection} } }`,
        variables: { data: args.data as McpJsonObject },
      })
      return result(data[`create${definition.item}`])
    },
  )

  server.registerTool(
    'update_entity',
    {
      description:
        'Update an entity through its generated GraphQL mutation and backend access rules. Without _status in data, the entity keeps its current publication status.',
      inputSchema: { entity: entitySchema, id: z.string().min(1), data: jsonObjectSchema },
    },
    async (args) => {
      const definition = getEntityDefinition(args.entity)
      const input = await getGraphQLArgumentType({
        operation: 'mutation',
        field: `update${definition.item}`,
        argument: 'data',
      })
      const data = await executeGraphQL({
        authorization,
        query: `mutation Update${definition.item}($id: String!, $data: ${input}) { update${definition.item}(id: $id, data: $data) { ${definition.selection} } }`,
        variables: {
          id: args.id,
          data: await withCurrentPublicationStatus({
            authorization,
            data: args.data as McpJsonObject,
            id: args.id,
            item: definition.item,
          }),
        },
      })
      return result(data[`update${definition.item}`])
    },
  )

  server.registerTool(
    'delete_entity',
    {
      description:
        'Delete an entity through its generated GraphQL mutation. Requires explicit confirmation.',
      inputSchema: { entity: entitySchema, id: z.string().min(1), confirmation: z.literal(true) },
    },
    async (args) => {
      const definition = getEntityDefinition(args.entity)
      const data = await executeGraphQL({
        authorization,
        query: `mutation Delete${definition.item}($id: String!) { delete${definition.item}(id: $id) { id } }`,
        variables: { id: args.id },
      })
      return result(data[`delete${definition.item}`])
    },
  )

  server.registerTool(
    'upload_media',
    {
      description: `Upload an image to this backend's media library as the authenticated user. Pass the returned id as the image field (heroImage for posts) of create_entity or update_entity. Give either sourceUrl, a public http(s) image URL the backend downloads (up to ${PUBLIC_IMAGE_MAX_BYTES / 1024 / 1024} MB), or base64 with filename and mimeType (up to about ${Math.floor((MCP_MEDIA_BASE64_MAX_LENGTH * 3) / 4 / 1024)} KB, because MCP requests are size-capped; use sourceUrl for larger images). Accepts JPEG, PNG, WebP, GIF, AVIF and SVG; the type is detected from the file content, and an SVG is stored as PNG.`,
      inputSchema: {
        sourceUrl: z
          .url({ protocol: /^https?$/ })
          .max(MCP_MEDIA_SOURCE_URL_MAX_LENGTH)
          .optional(),
        base64: z.base64().max(MCP_MEDIA_BASE64_MAX_LENGTH).optional(),
        filename: z.string().min(1).max(255).optional(),
        mimeType: z
          .string()
          .regex(/^image\/[\w.+-]+$/)
          .optional(),
        alt: z.string().max(TEXT_INPUT_MAX_LENGTH).optional(),
      },
    },
    async (args) => result(await uploadMediaForMcp(authorization, args)),
  )

  server.registerTool(
    'transfer_company',
    {
      description:
        'Administrators only: transfer a company to another user, with the products, jobs, and ventures under it that the previous owner created. Published and draft content stay as they are. Requires explicit confirmation.',
      inputSchema: {
        companyId: z.string().min(1),
        newOwnerId: z.string().min(1),
        confirmation: z.literal(true),
      },
    },
    async (args) =>
      result(await transferCompany(authorization, args.companyId, args.newOwnerId)),
  )

  server.registerTool(
    'publish_ai_reposts',
    {
      description: `Administrators only: publish company news reposts that you found, in place of the scheduled OpenAI discovery. Find a recent public source per company (list companies with list_entities companies, where noAutoPost not_equals true), write a factual title and a 1-3 sentence summary, and submit them here. The backend re-checks every item the way the scheduled run does: the URL must be on the company's own website or an allowed news or social domain, the page must be readable and published within maxAgeDays (default ${MANUAL_AI_REPOST_DEFAULT_MAX_AGE_DAYS}; publishedAt is used only when the page has no date), and its title, description or URL must name the company. Posts are published as the AI bot user with the page's image. Each result says created (with postId) or skipped with a reason: company-not-found, company-opted-out, source-not-allowed, source-unreadable, undated, too-old, not-about-company or duplicate.`,
      inputSchema: {
        items: z
          .array(
            z.object({
              companyId: z.string().min(1),
              url: z
                .url({ protocol: /^https?$/ })
                .max(MANUAL_AI_REPOST_URL_MAX_LENGTH),
              title: z.string().min(1).max(AI_REPOST_TITLE_MAX_LENGTH),
              description: z.string().min(1).max(AI_REPOST_DESCRIPTION_MAX_LENGTH),
              publishedAt: z.string().max(40).optional(),
            }),
          )
          .min(1)
          .max(MANUAL_AI_REPOST_MAX_ITEMS),
        maxAgeDays: z.number().int().min(1).max(MANUAL_AI_REPOST_MAX_AGE_DAYS_LIMIT).optional(),
      },
    },
    async (args) => result(await publishAiReposts(authorization, args)),
  )

  server.registerTool(
    'like_entity',
    {
      description: 'Like or unlike a company, product, job, venture, identity, post, or comment.',
      inputSchema: {
        entity: z.enum([
          'companies',
          'products',
          'jobs',
          'ventures',
          'identities',
          'posts',
          'comments',
        ]),
        id: z.string().min(1),
        liked: z.boolean(),
      },
    },
    async (args) => {
      const data = await executeGraphQL({
        authorization,
        query: `mutation SetLikeState($id: String!, $liked: Boolean!) { setLikeState(collection: ${args.entity}, id: $id, liked: $liked) { id hasLiked likeCount } }`,
        variables: { id: args.id, liked: args.liked },
      })
      return result(data.setLikeState)
    },
  )

  server.registerTool(
    'subscribe_to_entity',
    {
      description:
        'Subscribe the authenticated user to updates for a company, product, job, venture, identity, or post.',
      inputSchema: {
        entity: z.enum(['companies', 'products', 'jobs', 'ventures', 'identities', 'posts']),
        id: z.string().min(1),
      },
    },
    async (args) => {
      const targetCollection = args.entity === 'ventures' ? 'startups' : args.entity
      const data = await executeGraphQL({
        authorization,
        query: `mutation Subscribe($targetID: String!) { createNotificationSubscription(data: { targetCollection: ${targetCollection}, targetID: $targetID }) { id } }`,
        variables: { targetID: args.id },
      })
      return result(data.createNotificationSubscription)
    },
  )

  server.registerTool(
    'create_report',
    {
      description: 'Create a moderation report using the backend GraphQL mutation.',
      inputSchema: { data: jsonObjectSchema },
    },
    async (args) => {
      const data = await executeGraphQL({
        authorization,
        query:
          'mutation CreateReport($data: mutationReportInput!) { createReport(data: $data) { id contentLink reason createdAt userId { id } } }',
        variables: { data: args.data as McpJsonObject },
      })
      return result(data.createReport)
    },
  )

  server.registerTool(
    'create_information_request',
    {
      description: 'Create an information request using the backend GraphQL mutation.',
      inputSchema: { data: jsonObjectSchema },
    },
    async (args) => {
      const data = await executeGraphQL({
        authorization,
        query:
          'mutation CreateInformationRequest($data: mutationInformationRequestInput!) { createInformationRequest(data: $data) { id reason createdAt user { id } } }',
        variables: { data: args.data as McpJsonObject },
      })
      return result(data.createInformationRequest)
    },
  )

  server.registerTool(
    'describe_backend',
    {
      description:
        'FIRST STEP: describe this backend MCP server, its entities, schemas, supported filters, and operations before using any other tool.',
      inputSchema: {},
    },
    async () =>
      result({
        name: 'nswap-syndicated-backend',
        entities: getEntityCatalog(),
        operations: [
          'describe_entity_schema',
          'list',
          'search',
          'related',
          'get',
          'create',
          'update',
          'delete',
          'upload_media',
          'transfer_company',
          'publish_ai_reposts',
          'cart_get',
          'cart_add_item',
          'cart_set_item_quantity',
          'cart_remove_item',
          'cart_clear',
          'prepare_payment',
          'list_shipping_addresses',
          'save_shipping_address',
          'update_shipping_address',
          'delete_shipping_address',
          'list_seller_orders',
          'mark_seller_order_item_fulfilled',
          'mark_seller_order_item_rejected',
          'like',
          'subscribe',
          'report',
          'information-request',
        ],
      }),
  )

  return server
}
