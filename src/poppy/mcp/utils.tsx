import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createLocalReq, type Payload } from 'payload'
import {
  ToolResults,
  type ApiCall,
  type CompanyMcp,
} from '@datalayer/personal-agent-protocol/server'
import { createBackendMcpServer } from '@/mcp/server'
import { withMcpAccountRequest } from '@/mcp/graphql'
import { findPoppyAccount } from '../accounts/utils'
import {
  ACCOUNT_CHANGE_REFUSAL,
  ACCOUNT_READ_TOOLS,
  ACCOUNT_WRITE_TOOLS,
  ENTITY_READ_TOOLS,
  ENTITY_WRITE_TOOLS,
  OWNERSHIP_TOOLS,
  PAYOUT_FIELDS,
  POPPY_ALL_WRITE_SCOPES,
  POPPY_TOOLS,
  PROFILE_FIELDS,
  PUBLIC_MCP_ENTITIES,
  PUBLIC_MCP_TOOLS,
  PUBLIC_RECORDS_NOTE,
} from '../constants'

const getChangedFields = (args: Readonly<Record<string, unknown>>): string[] =>
  typeof args.data === 'object' && args.data !== null ? Object.keys(args.data) : []

const changesAccounts = (name: string, args: Readonly<Record<string, unknown>>): boolean =>
  ENTITY_WRITE_TOOLS.has(name) && args.entity === 'users'

const isOwnProfileUpdate = (
  name: string,
  args: Readonly<Record<string, unknown>>,
  accountId?: string,
): boolean =>
  name === 'update_entity' &&
  args.id === accountId &&
  getChangedFields(args).every((field) => PROFILE_FIELDS.includes(field))

/** Names the scope a call needs. Several scopes are separated by spaces and are all needed. */
export const requiredPoppyScope = (
  name: string,
  args: Readonly<Record<string, unknown>>,
): string | undefined => {
  if (PUBLIC_MCP_TOOLS.has(name)) {
    return undefined
  }
  if (ENTITY_READ_TOOLS.has(name)) {
    const entities =
      name === 'find_related_entities' ? [args.entity, args.relatedEntity] : [args.entity]
    return entities.every((entity) => typeof entity === 'string' && PUBLIC_MCP_ENTITIES.has(entity))
      ? undefined
      : 'account:read'
  }
  if (ACCOUNT_READ_TOOLS.has(name)) {
    return 'account:read'
  }
  if (OWNERSHIP_TOOLS.has(name)) {
    return POPPY_ALL_WRITE_SCOPES
  }
  if (
    ENTITY_WRITE_TOOLS.has(name) &&
    !(typeof args.entity === 'string' && PUBLIC_MCP_ENTITIES.has(args.entity))
  ) {
    return 'account:write'
  }
  if (
    ENTITY_WRITE_TOOLS.has(name) &&
    getChangedFields(args).some((field) => PAYOUT_FIELDS.has(field))
  ) {
    return POPPY_ALL_WRITE_SCOPES
  }
  return ACCOUNT_WRITE_TOOLS.has(name) ? 'account:write' : 'marketplace:write'
}

const withBackendClient = async <T,>(run: (client: Client) => Promise<T>): Promise<T> => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const server = createBackendMcpServer()
  const client = new Client({ name: 'nswap-poppy-adapter', version: '1.0.0' })
  try {
    await server.connect(serverTransport)
    await client.connect(clientTransport)
    return await run(client)
  } finally {
    await client.close()
    await server.close()
  }
}

export const createPoppyMcp = async (payload: Payload): Promise<CompanyMcp> => {
  const tools = await withBackendClient(async (client) =>
    (await client.listTools()).tools.filter((tool) => POPPY_TOOLS.has(tool.name)),
  )
  return {
    description:
      'Existing Nswap MCP tools with explicit consent, Poppy scopes and unchanged Payload account permissions.',
    tools: () =>
      tools.map((tool) =>
        requiredPoppyScope(tool.name, {})?.endsWith(':write')
          ? {
              ...tool,
              inputSchema: {
                ...tool.inputSchema,
                properties: {
                  ...tool.inputSchema.properties,
                  confirmation: { type: 'boolean', const: true },
                },
                required: Array.from(
                  new Set([...(tool.inputSchema.required || []), 'confirmation']),
                ),
              },
            }
          : { ...tool },
      ),
    call: async (name, args, call: ApiCall) => {
      if (!POPPY_TOOLS.has(name)) {
        return { isError: true, text: `${name} is not available here. Call tools/list for the tools that are.` }
      }
      const scope = requiredPoppyScope(name, args)
      if (
        scope &&
        (!call.accountId || !scope.split(' ').every((entry) => call.scopes.includes(entry)))
      ) {
        return ToolResults.insufficientScope(scope)
      }
      if (changesAccounts(name, args) && !isOwnProfileUpdate(name, args, call.accountId)) {
        return { isError: true, text: ACCOUNT_CHANGE_REFUSAL }
      }
      if (scope?.endsWith(':write') && args.confirmation !== true) {
        return {
          isError: true,
          text: 'Obtain explicit user confirmation and send confirmation: true before this change.',
        }
      }
      const execute = async (note?: string) => {
        const result = await withBackendClient((client) =>
          client.callTool({ name, arguments: { ...args } }),
        )
        const content = Array.isArray(result.content) ? result.content : []
        return {
          text: JSON.stringify(note ? [...content, { type: 'text', text: note }] : content),
          isError: Boolean(result.isError),
        }
      }
      if (!call.accountId) {
        return execute()
      }
      const user = await findPoppyAccount(payload, call.accountId)
      if (!user) {
        return { isError: true, text: 'This account is not permitted to access the marketplace.' }
      }
      // A public read shows what any visitor sees, unless the account also shared its private records.
      if (!scope && !call.scopes.includes('account:read')) {
        return execute(ENTITY_READ_TOOLS.has(name) ? PUBLIC_RECORDS_NOTE : undefined)
      }
      const request = await createLocalReq({ user: { ...user, collection: 'users' } }, payload)
      return withMcpAccountRequest(request, () => execute())
    },
  }
}
