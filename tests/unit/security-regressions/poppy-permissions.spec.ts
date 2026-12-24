import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Payload } from 'payload'
import type { User } from '@/payload-types'

vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'unit-test-email',
    defaultFromAddress: 'unit@example.test',
    defaultFromName: 'Unit tests',
    sendEmail: vi.fn(),
  }),
}))
const graphql = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('@/mcp/graphql', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/mcp/graphql')>()),
  executeGraphQL: graphql.execute,
  getGraphQLArgumentType: async () => 'FixtureInput',
  hasGraphQLField: async () => false,
}))

vi.stubEnv('BETTER_AUTH_SECRET', 'unit-test-secret-not-a-production-credential')
vi.stubEnv('PAYLOAD_SECRET', 'unit-test-payload-secret')
vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://backend.example')
vi.stubEnv('NEXT_PUBLIC_FRONTEND_URL', 'https://frontend.example')
// Loads the configuration only; nothing connects to MongoDB.
const config = await (await import('@/payload.config')).default
const { createPoppyMcp, requiredPoppyScope } = await import('@/poppy/mcp/utils')
const { createBackendMcpServer } = await import('@/mcp/server')
const { getMcpAccountRequest } = await import('@/mcp/graphql')
const { PAYOUT_FIELDS, POPPY_TOOLS } = await import('@/poppy/constants')
afterAll(() => vi.unstubAllEnvs())

const ACCOUNT_ID = 'account'
const context = (scopes: string[]) => ({
  method: 'TOOL',
  path: '',
  query: {},
  body: {},
  accountId: ACCOUNT_ID,
  scopes,
  clientId: 'https://agent.example/agent.json',
})

const SHARED_CONTENT_FIELDS = [
  'id',
  'createdAt',
  'updatedAt',
  'createdBy',
  'serverURL',
  'isSubscribed',
  'completenessScore',
  'likeCount',
  'lastLikeAt',
  'subscriberCount',
  'contentRankScore',
  'hasLiked',
  'publicationNotifiedAt',
  '_status',
]
const COMPANY_CONTENT_FIELDS = [
  ...SHARED_CONTENT_FIELDS,
  'ownershipTransfer',
  'isPrivate',
  'noAutoPost',
  'verification',
  'name',
  'website',
  'phone',
  'email',
  'canAcceptThirdwebDonations',
  'paymentWebhookSecret',
  'image',
  'gallery',
  'description',
  'identity',
  'allowedIdentities',
  'disallowedIdentities',
]
const PRODUCT_CONTENT_FIELDS = [
  ...SHARED_CONTENT_FIELDS,
  'inventory',
  'unlimitedInventory',
  'enableVariants',
  'variantTypes',
  'variants',
  'priceInUSDEnabled',
  'priceInUSD',
  'name',
  'company',
  'relatedProducts',
  'companyIdentityId',
  'url',
  'listingType',
  'location',
  'locationPoint',
  'recurrence',
  'startsAt',
  'endsAt',
  'repeatDays',
  'repeatUntil',
  'timeZone',
  'rentPeriod',
  'availability',
  'calendarImports',
  'blockedNights',
  'availableNights',
  'expiresAt',
  'isExpired',
  'upcomingAvailability',
  'nextStartsAt',
  'nextEndsAt',
  'orderable',
  'priceInETH',
  'priceInSOL',
  'priceInTRX',
  'image',
  'gallery',
  'description',
  'properties',
  'parameters',
  'purchaseCount',
  'operationalUpdatedAt',
  'inventoryApplications',
  'purchaseApplications',
  'deletedAt',
]
const VENTURE_CONTENT_FIELDS = [
  ...SHARED_CONTENT_FIELDS,
  'operationalUpdatedAt',
  'title',
  'company',
  'description',
  'image',
  'identity',
  'fundsNeeded',
  'lookingFor',
  'alreadyHave',
  'stage',
  'involvedUsers',
]

const createMcp = () => {
  const payload = mockDeep<Payload>()
  Object.assign(payload, { config })
  payload.findByID.mockResolvedValue(
    mock<User>({ id: ACCOUNT_ID, role: ['user'], banned: false, name: 'Fixture' }),
  )
  return createPoppyMcp(payload)
}

const listBackendTools = async (): Promise<string[]> => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const server = createBackendMcpServer()
  const client = new Client({ name: 'fixture', version: '1.0.0' })
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  const { tools } = await client.listTools()
  await client.close()
  return tools.map((tool) => tool.name)
}

describe('Poppy permissions', () => {
  const callers: Array<string | undefined> = []

  beforeEach(() => {
    callers.length = 0
    graphql.execute.mockReset().mockImplementation(async () => {
      callers.push(getMcpAccountRequest()?.user?.id)
      return {
        Products: { docs: [] },
        transferCompanyOwnership: { products: 0 },
        updateCompany: { id: 'company' },
        updateUser: { id: 'account' },
      }
    })
  })

  it('assigns a permission to every tool of the backend', async () => {
    const tools = await listBackendTools()
    expect(tools.filter((tool) => !POPPY_TOOLS.has(tool))).toEqual([])
    const mcp = await createMcp()
    expect(mcp.tools().map((tool) => tool.name).sort()).toEqual([...tools].sort())
  })

  it('does not run a tool that has no permission assigned', async () => {
    const mcp = await createMcp()
    const response = await mcp.call(
      'unassigned_tool',
      { confirmation: true },
      context(['marketplace:write', 'account:write']),
    )
    expect(response.isError).toBe(true)
    expect(response.text).toContain('unassigned_tool')
  })

  it('needs both write permissions to transfer a company', async () => {
    const mcp = await createMcp()
    const transfer = { companyId: 'company', newOwnerId: 'other', confirmation: true }
    const needed = 'marketplace:write account:write'
    expect(requiredPoppyScope('transfer_company', transfer)).toBe(needed)
    const refused = await Promise.all(
      ['marketplace:write', 'account:write'].map((scope) =>
        mcp.call('transfer_company', transfer, context([scope])),
      ),
    )
    expect(refused.map((response) => response.refusal)).toEqual([
      [403, 'insufficient_scope', needed],
      [403, 'insufficient_scope', needed],
    ])
    const allowed = await mcp.call(
      'transfer_company',
      transfer,
      context(['marketplace:write', 'account:write']),
    )
    expect(allowed.refusal).toBeUndefined()
  })

  it('keeps content tools on the marketplace permission alone', () => {
    expect(
      ['create_post', 'like_entity', 'subscribe_to_entity', 'upload_media', 'publish_ai_reposts'].map(
        (tool) => requiredPoppyScope(tool, {}),
      ),
    ).toEqual(Array.from({ length: 5 }, () => 'marketplace:write'))
  })

  it('needs both write permissions to change where money goes', async () => {
    const needed = 'marketplace:write account:write'
    const mcp = await createMcp()
    const change = {
      entity: 'companies',
      id: 'company',
      data: { cryptoAddresses: { chain: 'ethereum', address: '0x' }, name: 'Fixture' },
      confirmation: true,
    }
    expect((await mcp.call('update_entity', change, context(['marketplace:write']))).refusal).toEqual(
      [403, 'insufficient_scope', needed],
    )
    expect(
      (await mcp.call('update_entity', change, context(['marketplace:write', 'account:write'])))
        .refusal,
    ).toBeUndefined()
    expect(
      requiredPoppyScope('create_entity', { entity: 'products', data: { cryptoAddresses: null } }),
    ).toBe(needed)
    expect(
      requiredPoppyScope('update_entity', { entity: 'products', data: { description: 'Fixture' } }),
    ).toBe('marketplace:write')
  })

  it.each([
    { slug: 'companies', content: COMPANY_CONTENT_FIELDS },
    { slug: 'products', content: PRODUCT_CONTENT_FIELDS },
    { slug: 'startups', content: VENTURE_CONTENT_FIELDS },
  ])('sorts every $slug field into content or payout settings', ({ slug, content }) => {
    const collection = config.collections.find((entry) => entry.slug === slug)
    const fields = (collection?.flattenedFields ?? []).map((field) => field.name)
    // A new field that decides where money goes belongs in PAYOUT_FIELDS, any other in the list above.
    expect(fields.filter((field) => !PAYOUT_FIELDS.has(field) && !content.includes(field))).toEqual([])
  })

  it('lets an agent update the profile it works for', async () => {
    const mcp = await createMcp()
    const response = await mcp.call(
      'update_entity',
      {
        entity: 'users',
        id: ACCOUNT_ID,
        data: { name: 'Fixture', phone: '1', shippingAddress: {}, wallets: [] },
        confirmation: true,
      },
      context(['account:write']),
    )
    expect(response.isError, response.text).toBe(false)
    expect(callers).toContain(ACCOUNT_ID)
  })

  it.each([
    { name: 'update_entity', args: { id: ACCOUNT_ID, data: { role: ['admin'] } } },
    { name: 'update_entity', args: { id: ACCOUNT_ID, data: { email: 'new@example.com', name: 'Fixture' } } },
    { name: 'update_entity', args: { id: 'other', data: { name: 'Fixture' } } },
    { name: 'create_entity', args: { data: { name: 'Fixture' } } },
    { name: 'delete_entity', args: { id: ACCOUNT_ID } },
  ])('leaves other account changes to a signed-in person ($name)', async ({ name, args }) => {
    const mcp = await createMcp()
    const response = await mcp.call(
      name,
      { ...args, entity: 'users', confirmation: true },
      context(['marketplace:write', 'account:write']),
    )
    expect(response.isError).toBe(true)
    expect(response.text).toContain('signed in to the marketplace')
    expect(callers).toEqual([])
  })

  it.each([
    { scopes: ['marketplace:read'], caller: undefined },
    { scopes: ['marketplace:read', 'marketplace:write'], caller: undefined },
    { scopes: ['marketplace:read', 'account:read'], caller: ACCOUNT_ID },
  ])('reads public records as a visitor without account:read ($scopes)', async ({ scopes, caller }) => {
    const mcp = await createMcp()
    const response = await mcp.call('list_entities', { entity: 'products' }, context(scopes))
    expect(new Set(callers)).toEqual(new Set([caller]))
    expect(response.text?.includes('account:read')).toBe(caller === undefined)
  })

  it('still refuses a banned account', async () => {
    const payload = mockDeep<Payload>()
    payload.findByID.mockResolvedValue(mock<User>({ id: ACCOUNT_ID, banned: true }))
    const mcp = await createPoppyMcp(payload)
    const response = await mcp.call(
      'list_entities',
      { entity: 'products' },
      context(['marketplace:read']),
    )
    expect(response.isError).toBe(true)
    expect(callers).toEqual([])
  })
})
