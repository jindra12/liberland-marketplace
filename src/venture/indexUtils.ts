import chunk from 'lodash/chunk.js'
import sortBy from 'lodash/sortBy.js'
import uniq from 'lodash/uniq.js'
import uniqBy from 'lodash/uniqBy.js'
import { Contract, type Event, type EventFilter } from '@ethersproject/contracts'
import type { StaticJsonRpcProvider } from '@ethersproject/providers'
import { MaxBufferError } from 'get-stream'
import { APIError, type PayloadRequest } from 'payload'
import { getThirdwebRpcUrlForEvmChain } from '@/crypto/thirdweb'
import type { Startup } from '@/payload-types'
import {
  CONTRACT_ADDRESS,
  DAO_EVENTS,
  INDEX_BLOCK_PAGE_SIZE,
  INDEX_LONG_PROPOSALS_BYTES,
  INDEX_MAX_NEW_POOLS,
  INDEX_MAX_POOLS,
  INDEX_MAX_PROPOSAL_BYTES,
  INDEX_MAX_PROPOSALS,
  INDEX_MAX_SYMBOL_LENGTH,
  INDEX_PROPOSAL_EXCERPT_LENGTH,
  INDEX_SHORT_PROPOSAL_BYTES,
  INDEX_SHORTENED_PROPOSAL_NOTICE,
  INDEX_TOKEN_BATCH_SIZE,
  POOL_EVENTS,
  TOKEN_METADATA,
  ZERO_ADDRESS,
} from './constants'
import { VentureRpcProvider } from './rpcProvider'
import type { IndexedPool, IndexedProposal, VentureIndexSnapshot } from './types'

type Deployment = NonNullable<Startup['contractDeployments']>[number]

const currencyMetadata = async (provider: StaticJsonRpcProvider, address: string) => {
  if (address === ZERO_ADDRESS) {
    return { address, symbol: 'ETH', decimals: 18 }
  }
  const token = new Contract(address, TOKEN_METADATA, provider)
  const [symbol, decimals] = await Promise.all([token.symbol(), token.decimals()])
  if (!Number.isSafeInteger(Number(decimals)) || Number(decimals) < 0 || Number(decimals) > 255) {
    throw new APIError(`Token ${address} returned invalid decimals.`, 400)
  }
  return {
    address,
    symbol: String(symbol).slice(0, INDEX_MAX_SYMBOL_LENGTH),
    decimals: Number(decimals),
  }
}

/** Reads every token once, a few at a time, however many pools use it. */
const readCurrencies = async (provider: StaticJsonRpcProvider, addresses: string[]) =>
  chunk(uniq(addresses), INDEX_TOKEN_BATCH_SIZE).reduce(async (previous, batch) => {
    const currencies = await previous
    const results = await Promise.allSettled(
      batch.map((address) => currencyMetadata(provider, address)),
    )
    batch.forEach((address, index) => currencies.set(address, results[index]))
    return currencies
  }, Promise.resolve(new Map<string, PromiseSettledResult<IndexedPool['currency0']>>()))

/** Throws when the event does not decode: its arguments are missing, or reading one of them fails. */
const readPool = (event: Event): Pick<IndexedPool, 'id' | 'key'> => {
  if (!event.args) {
    throw new Error('The pool event does not match its signature.')
  }
  return {
    id: String(event.args.id),
    key: {
      currency0: String(event.args.currency0),
      currency1: String(event.args.currency1),
      fee: Number(event.args.fee),
      tickSpacing: Number(event.args.tickSpacing),
      hooks: String(event.args.hooks),
    },
  }
}

/** Throws when the event does not decode: its arguments are missing, or reading one of them fails. */
const readProposal = (event: Event): IndexedProposal => {
  if (!event.args) {
    throw new Error('The proposal event does not match its signature.')
  }
  return {
    id: String(event.args.proposalId),
    proposer: String(event.args.proposer),
    description: String(event.args.description),
    targets: Array.from(event.args.targets),
    values: Array.from(event.args[3], String),
    calldatas: Array.from(event.args.calldatas),
  }
}

/** The description identifies a proposal on chain, so a shortened proposal says that it is incomplete. */
const shortenProposal = (proposal: IndexedProposal): IndexedProposal => ({
  id: proposal.id,
  proposer: proposal.proposer,
  description: `${INDEX_SHORTENED_PROPOSAL_NOTICE} ${proposal.description.slice(0, INDEX_PROPOSAL_EXCERPT_LENGTH)}`,
  targets: [],
  values: [],
  calldatas: [],
})

/** Keeps the newest proposals. Long ones stay complete, newest first, while there is room for them. */
export const fitProposals = (proposals: IndexedProposal[]): IndexedProposal[] =>
  proposals.slice(-INDEX_MAX_PROPOSALS).reduceRight<{
    longBytes: number
    fitted: IndexedProposal[]
  }>(
    (result, proposal) => {
      const size = Buffer.byteLength(JSON.stringify(proposal))
      if (size <= INDEX_SHORT_PROPOSAL_BYTES) {
        return { ...result, fitted: [proposal, ...result.fitted] }
      }
      const longBytes = result.longBytes + size
      if (size <= INDEX_MAX_PROPOSAL_BYTES && longBytes <= INDEX_LONG_PROPOSALS_BYTES) {
        return { longBytes, fitted: [proposal, ...result.fitted] }
      }
      return { ...result, fitted: [shortenProposal(proposal), ...result.fitted] }
    },
    { longBytes: 0, fitted: [] },
  ).fitted

type EventQuery = (fromBlock: number, toBlock: number) => Promise<Event[]>

/** Reads one block range, or a shorter one when the network cannot answer for all of it. */
const readEvents = async (
  queries: EventQuery[],
  fromBlock: number,
  toBlock: number,
): Promise<{ events: Event[][]; toBlock: number }> => {
  try {
    return {
      events: await Promise.all(queries.map((query) => query(fromBlock, toBlock))),
      toBlock,
    }
  } catch (error) {
    if (toBlock === fromBlock) {
      throw error
    }
    return readEvents(queries, fromBlock, fromBlock + Math.floor((toBlock - fromBlock) / 10))
  }
}

/** Leaves out the events that `read` rejects and reports them once, with the first reason. */
const decodeEvents = <T>(
  events: Event[],
  read: (event: Event) => T,
  onSkipped: (skipped: number, reason: Error) => void,
): T[] => {
  const failures: Error[] = []
  const decoded = events.flatMap((event) => {
    try {
      return [read(event)]
    } catch (error) {
      failures.push(error instanceof Error ? error : new Error(String(error)))
      return []
    }
  })
  if (failures.length > 0) {
    onSkipped(failures.length, failures[0])
  }
  return decoded
}

export const syncVentureIndex = async (
  req: PayloadRequest,
  ventureID: string,
  deployment: Deployment,
): Promise<VentureIndexSnapshot> => {
  const chainId = Number(deployment.chainId)
  if (
    ![1, 11155111, 31337].includes(chainId) ||
    deployment.chain !== 'ethereum' ||
    !deployment.daoAddress ||
    !deployment.tokenAddress ||
    !deployment.poolManagerAddress ||
    deployment.deploymentBlock === null ||
    deployment.deploymentBlock === undefined
  ) {
    throw new APIError(
      'This deployment needs an Ethereum network, contract addresses, and its deployment block.',
      400,
    )
  }
  // The RPC client would look up anything else as a name.
  if (
    [deployment.daoAddress, deployment.tokenAddress, deployment.poolManagerAddress].some(
      (address) => !CONTRACT_ADDRESS.test(address),
    )
  ) {
    throw new APIError(
      'The DAO, token and PoolManager addresses of this deployment must be 0x contract addresses. Register a deployment with 0x addresses to index it.',
      400,
    )
  }
  const rpcUrl = chainId === 31337 ? 'http://127.0.0.1:8545' : getThirdwebRpcUrlForEvmChain(chainId)
  if (!rpcUrl) {
    throw new APIError('Thirdweb RPC is not configured for Venture indexing.', 503)
  }
  const provider = new VentureRpcProvider({ url: rpcUrl, skipFetchSetup: true }, chainId)
  provider.disableCcipRead = true
  const latest = await provider.getBlockNumber()
  if (deployment.deploymentBlock > latest) {
    throw new APIError(
      'The deployment block is ahead of this network. The test fork may have been reset.',
      400,
    )
  }
  if ((await provider.getCode(deployment.daoAddress)) === '0x') {
    throw new APIError(
      'The deployed DAO is not present on this network. The test fork may have been reset.',
      400,
    )
  }
  const key = `${ventureID}:${chainId}:${deployment.daoAddress.toLowerCase()}`
  const existing = (
    await req.payload.find({
      collection: 'venture-chain-indexes',
      where: { key: { equals: key } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
      req,
    })
  ).docs[0]
  const cursor =
    existing && existing.lastBlock <= latest ? await provider.getBlock(existing.lastBlock) : null
  const valid = existing && cursor?.hash === existing.blockHash
  const fromBlock = valid ? existing.lastBlock + 1 : deployment.deploymentBlock
  const previousPools = valid ? (existing.pools as IndexedPool[]) : []
  const previousProposals = valid ? (existing.proposals as IndexedProposal[]) : []
  if (fromBlock > latest) {
    return {
      pools: previousPools,
      proposals: previousProposals,
      lastBlock: existing!.lastBlock,
      blockHash: existing!.blockHash,
      hasMore: false,
    }
  }
  const manager = new Contract(deployment.poolManagerAddress, POOL_EVENTS, provider)
  const dao = new Contract(deployment.daoAddress, DAO_EVENTS, provider)
  const queryEvents =
    (contract: Contract, filter: EventFilter): EventQuery =>
    async (from, to) => {
      try {
        return await contract.queryFilter(filter, from, to)
      } catch (error) {
        if (from !== to || !(error instanceof MaxBufferError)) {
          throw error
        }
        req.payload.logger.error({
          err: error,
          ventureID,
          block: from,
          msg: 'Skipping the events of one block for a Venture: they are too large.',
        })
        return []
      }
    }
  const {
    events: [firstPools, secondPools, proposalEvents],
    toBlock,
  } = await readEvents(
    [
      queryEvents(manager, manager.filters.Initialize(null, deployment.tokenAddress, null)),
      queryEvents(manager, manager.filters.Initialize(null, null, deployment.tokenAddress)),
      queryEvents(dao, dao.filters.ProposalCreated()),
    ],
    fromBlock,
    Math.min(latest, fromBlock + INDEX_BLOCK_PAGE_SIZE - 1),
  )
  const logSkippedEvents = (skipped: number, err: Error) =>
    req.payload.logger.error({
      err,
      ventureID,
      skipped,
      msg: 'Skipping Venture events that could not be decoded.',
    })
  const indexedPoolIDs = new Set(previousPools.map((pool) => pool.id))
  const newPools = uniqBy(
    decodeEvents([...firstPools, ...secondPools], readPool, logSkippedEvents),
    'id',
  ).filter((pool) => !indexedPoolIDs.has(pool.id))
  const isExchangePool = (pool: Pick<IndexedPool, 'id'>) =>
    pool.id === deployment.exchangePoolId?.toLowerCase()
  const room = previousPools.length < INDEX_MAX_POOLS ? INDEX_MAX_NEW_POOLS : 0
  // Other pools never displace the deployment's own exchange pool.
  const selectedPools = sortBy(newPools, (pool) => !isExchangePool(pool)).filter(
    (pool, index) => index < room || isExchangePool(pool),
  )
  if (selectedPools.length < newPools.length) {
    req.payload.logger.warn({
      ventureID,
      skipped: newPools.length - selectedPools.length,
      msg: 'Skipping Venture pools: the page or the index holds too many.',
    })
  }
  const currencies = await readCurrencies(
    provider,
    selectedPools.flatMap((pool) => [pool.key.currency0, pool.key.currency1]),
  )
  const discoveredPools = selectedPools.flatMap((pool): IndexedPool[] => {
    const currency0 = currencies.get(pool.key.currency0)!
    const currency1 = currencies.get(pool.key.currency1)!
    if (currency0.status === 'fulfilled' && currency1.status === 'fulfilled') {
      return [{ ...pool, currency0: currency0.value, currency1: currency1.value }]
    }
    req.payload.logger.error({
      err: [currency0, currency1].find((currency) => currency.status === 'rejected')?.reason,
      ventureID,
      poolID: pool.id,
      msg: 'Skipping an unusable Venture pool: token metadata could not be read. No token decimals were assumed.',
    })
    return []
  })
  const discoveredProposals = decodeEvents(proposalEvents, readProposal, logSkippedEvents)
  const pools = Array.from(
    new Map([...previousPools, ...discoveredPools].map((pool) => [pool.id, pool])).values(),
  )
  const proposals = fitProposals(
    Array.from(
      new Map(
        [...previousProposals, ...discoveredProposals].map((proposal) => [proposal.id, proposal]),
      ).values(),
    ),
  )
  const blockHash = (await provider.getBlock(toBlock)).hash
  const data = { key, pools, proposals, lastBlock: toBlock, blockHash }
  if (existing) {
    await req.payload.update({
      collection: 'venture-chain-indexes',
      id: existing.id,
      data,
      overrideAccess: true,
      req,
    })
  } else {
    await req.payload.create({
      collection: 'venture-chain-indexes',
      data,
      overrideAccess: true,
      req,
    })
  }
  return { pools, proposals, lastBlock: toBlock, blockHash, hasMore: toBlock < latest }
}
