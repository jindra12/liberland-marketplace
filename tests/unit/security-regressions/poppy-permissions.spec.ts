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
const { POPPY_TOOLS } = await import('@/poppy/constants')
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
})
