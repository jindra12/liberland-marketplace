import { Contract, ContractFactory, type Event } from '@ethersproject/contracts'
import { StaticJsonRpcProvider } from '@ethersproject/providers'
import { vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { PaginatedDocs, PayloadRequest } from 'payload'
import type { Startup, VentureChainIndex } from '@/payload-types'
import { DAO_EVENTS, POOL_EVENTS, ZERO_ADDRESS } from '@/venture/constants'
import type { IndexedPool, IndexedProposal } from '@/venture/types'

export const createVentureIndexRequest = (ventureID: string) => {
  const req = mockDeep<PayloadRequest>()
  req.user = null
  req.routeParams = { id: ventureID }
  req.query = { deploymentId: 'deployment' }
  req.payload.findByID.mockResolvedValue(mock<Startup>({ id: ventureID,
    contractDeployments: [{ id: 'deployment', chain: 'ethereum', tokenAddress: `0x${'11'.repeat(20)}` }],
  }))
  return req
}

const daoInterface = ContractFactory.getInterface(DAO_EVENTS)

export const encodeProposal = (id: number, description: string) =>
  daoInterface.encodeEventLog(daoInterface.getEvent('ProposalCreated'), [
    id,
    `0x${'55'.repeat(20)}`,
    [`0x${'66'.repeat(20)}`],
    [0],
    [''],
    ['0x1234'],
    1,
    2,
    description,
  ])

/** Decodes the log the way the contract client does, including its handling of undecodable data. */
export const createProposalEvent = (log: ReturnType<typeof encodeProposal>): Event => {
  const event = Object.assign(mock<Event>(), { args: undefined, transactionHash: '0xproposal' })
  try {
    return Object.assign(event, {
      args: daoInterface.decodeEventLog('ProposalCreated', log.data, log.topics),
    })
  } catch {
    return event
  }
}

export const createVentureIndexFixture = (
  brokenMethod?: 'symbol' | 'decimals',
  options: {
    exchangePoolId?: string
    pools?: Array<{ currency0: string; id: string }>
    proposals?: Event[]
    queryProposals?: (fromBlock: number, toBlock: number) => Promise<Event[]>
    storedPools?: IndexedPool[]
    symbol?: string
  } = {},
) => {
  const req = mockDeep<PayloadRequest>()
  const blockHash = `0x${'ff'.repeat(32)}`
  const stored = options.storedPools
    ? [{ id: 'index', lastBlock: 50, blockHash, pools: options.storedPools, proposals: [] }]
    : []
  req.payload.find.mockResolvedValue(
    Object.assign(mock<PaginatedDocs<VentureChainIndex>>(), { docs: stored }),
  )
  const deployment = mock<NonNullable<Startup['contractDeployments']>[number]>({
    chain: 'ethereum',
    chainId: '31337',
    deploymentBlock: 1,
    daoAddress: `0x${'11'.repeat(20)}`,
    tokenAddress: `0x${'22'.repeat(20)}`,
    poolManagerAddress: `0x${'33'.repeat(20)}`,
    exchangePoolId: options.exchangePoolId,
  })
  const hostileToken = `0x${'44'.repeat(20)}`
  const provider = mockDeep<StaticJsonRpcProvider>()
  provider.getBlockNumber.mockResolvedValue(100)
  provider.getCode.mockResolvedValue('0x1234')
  provider.getBlock.mockResolvedValue(
    mock<Awaited<ReturnType<StaticJsonRpcProvider['getBlock']>>>({ hash: blockHash }),
  )
  vi.mocked(StaticJsonRpcProvider).mockImplementation(() => provider)
  const eventInterface = ContractFactory.getInterface(POOL_EVENTS)
  const pools = options.pools ?? [
    { id: `0x${'1'.repeat(64)}`, currency0: ZERO_ADDRESS },
    { id: `0x${'2'.repeat(64)}`, currency0: hostileToken },
  ]
  const events = pools.map((pool) => {
    const encoded = eventInterface.encodeEventLog(eventInterface.getEvent('Initialize'), [
      pool.id,
      pool.currency0,
      deployment.tokenAddress,
      3000,
      60,
      ZERO_ADDRESS,
      '79228162514264337593543950336',
      0,
    ])
    return Object.assign(mock<Event>(), {
      args: eventInterface.decodeEventLog('Initialize', encoded.data, encoded.topics),
    })
  })
  const reads = { active: 0, highest: 0, symbols: 0 }
  const readSymbol = async () => {
    reads.symbols += 1
    reads.active += 1
    reads.highest = Math.max(reads.highest, reads.active)
    await Promise.resolve()
    reads.active -= 1
    return options.symbol ?? 'FIX'
  }
  vi.mocked(Contract).mockImplementation((address) => {
    if (address === deployment.poolManagerAddress) {
      return Object.assign(mock<Contract>(), {
        filters: {
          Initialize: vi.fn((_: null, currency0: string | null) => ({ address, currency0 })),
        },
        // Every fixture pool lists the venture's token second.
        queryFilter: vi.fn(async (filter: { currency0: string | null }) =>
          filter.currency0 ? [] : events,
        ),
      })
    }
    if (address === deployment.daoAddress) {
      return Object.assign(mock<Contract>(), {
        filters: { ProposalCreated: vi.fn(() => ({ address })) },
        queryFilter: vi.fn(async (_: { address: string }, fromBlock: number, toBlock: number) =>
          options.queryProposals
            ? options.queryProposals(fromBlock, toBlock)
            : (options.proposals ?? []),
        ),
      })
    }
    const token = Object.assign(mock<Contract>(), {
      symbol: vi.fn(readSymbol),
      decimals: vi.fn().mockResolvedValue(18),
    })
    if (address === hostileToken && brokenMethod) {
      token[brokenMethod].mockRejectedValue(new Error('Untrusted token metadata reverted'))
    }
    return token
  })
  return { req, deployment, provider, reads, goodPoolId: `0x${'1'.repeat(64)}` }
}

export const createProposals = (count: number, description: string): IndexedProposal[] =>
  Array.from({ length: count }, (_, index) => ({
    id: String(index),
    proposer: `0x${'55'.repeat(20)}`,
    description,
    targets: [`0x${'66'.repeat(20)}`],
    values: ['0'],
    calldatas: ['0x1234'],
  }))
