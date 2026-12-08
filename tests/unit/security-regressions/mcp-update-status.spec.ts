import { describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createBackendMcpServer } from '@/mcp/server'
import { executeGraphQL, hasGraphQLField } from '@/mcp/graphql'
import type { McpJsonObject } from '@/mcp/types'

vi.mock('@payload-config', () => ({ default: {} }))
vi.mock('@/mcp/graphql', () => ({
  executeGraphQL: vi.fn(async (options: { query: string }) =>
    options.query.startsWith('query')
      ? { Company: { _status: 'published' } }
      : { updateCompany: { id: 'company' } },
  ),
  getGraphQLArgumentType: vi.fn(async () => 'mutationCompanyUpdateInput'),
  hasGraphQLField: vi.fn(async () => true),
}))

const updateCompany = async (data: McpJsonObject) => {
  vi.mocked(executeGraphQL).mockClear()
  const server = createBackendMcpServer()
  const client = new Client({ name: 'update-status-regression', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(serverTransport)
    await client.connect(clientTransport)
    await client.callTool({
      name: 'update_entity',
      arguments: { entity: 'companies', id: 'company', data },
    })
    return vi.mocked(executeGraphQL).mock.calls.at(-1)?.[0].variables?.data
  } finally {
    await client.close()
    await server.close()
  }
}

describe('MCP update_entity publication status', () => {
  it('keeps a published company published when the edit does not mention _status', async () => {
    expect(await updateCompany({ isPrivate: false })).toEqual({
      isPrivate: false,
      _status: 'published',
    })
  })

  it('uses an explicit _status as given', async () => {
    expect(await updateCompany({ _status: 'draft' })).toEqual({ _status: 'draft' })
    expect(executeGraphQL).toHaveBeenCalledTimes(1)
  })

  it('leaves data alone for entities without drafts', async () => {
    vi.mocked(hasGraphQLField).mockResolvedValueOnce(false)
    expect(await updateCompany({ name: 'Renamed' })).toEqual({ name: 'Renamed' })
    expect(executeGraphQL).toHaveBeenCalledTimes(1)
  })
})
