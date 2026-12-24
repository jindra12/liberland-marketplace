export const POOL_EVENTS = [
  'event Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)',
]
export const DAO_EVENTS = [
  'event ProposalCreated(uint256 proposalId,address proposer,address[] targets,uint256[] values,string[] signatures,bytes[] calldatas,uint256 voteStart,uint256 voteEnd,string description)',
]
export const TOKEN_METADATA = [
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
]
export const CONTRACT_ADDRESS = /^0x[\da-fA-F]{40}$/
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
export const INDEX_BLOCK_PAGE_SIZE = 1000
/** New pools read from one block page; each one can need the metadata of another token. */
export const INDEX_MAX_NEW_POOLS = 100
/** Tokens whose metadata is read at the same time. */
export const INDEX_TOKEN_BATCH_SIZE = 5
/** The longest token symbol that a deployment registration accepts too. */
export const INDEX_MAX_SYMBOL_LENGTH = 100
export const INDEX_RPC_TIMEOUT_MS = 30_000
/** Largest event response read for one block range; larger ranges are split. */
export const INDEX_MAX_LOG_BYTES = 8 * 1024 * 1024
/**
 * Stored pools and proposals together stay below VENTURE_INDEX_CACHE_MAX_BYTES, so an index always fits
 * its cache and its database document.
 */
export const INDEX_MAX_POOLS = 1000
export const INDEX_MAX_PROPOSALS = 1000
/** Room for the full text and actions of long proposals, newest first. */
export const INDEX_LONG_PROPOSALS_BYTES = 3 * 1024 * 1024
/** The venture page accepts descriptions of 50,000 characters. */
export const INDEX_MAX_PROPOSAL_BYTES = 256 * 1024
/** Proposals up to this size are never shortened; a shortened proposal always fits. */
export const INDEX_SHORT_PROPOSAL_BYTES = 2560
export const INDEX_PROPOSAL_EXCERPT_LENGTH = 300
export const INDEX_SHORTENED_PROPOSAL_NOTICE =
  '[This proposal is too large to show in full. Read its complete text and actions on a block explorer before you vote on it, queue it or execute it.]'
/** Every deployment is indexed separately, from its own deployment block. */
export const MAX_CONTRACT_DEPLOYMENTS = 50
export const VENTURE_INDEX_CACHE_TTL_MS = 15_000
export const VENTURE_INDEX_CACHE_MAX_BYTES = 8 * 1024 * 1024

/** Calls to the hosted test fork per client; a wallet page makes a few dozen. */
export const PUBLIC_TEST_RPC_CALLS_PER_MINUTE = 600
export const PUBLIC_TEST_RPC_MAX_RESPONSE_BYTES = 2 * 1024 * 1024
export const PUBLIC_TEST_RPC_METHODS = [
  'eth_chainId', 'eth_blockNumber', 'eth_call', 'eth_estimateGas',
  'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_feeHistory',
  'eth_getBalance', 'eth_getCode', 'eth_getStorageAt', 'eth_getLogs',
  'eth_getBlockByHash', 'eth_getBlockByNumber',
  'eth_getBlockTransactionCountByHash', 'eth_getBlockTransactionCountByNumber',
  'eth_getTransactionByHash', 'eth_getTransactionCount', 'eth_getTransactionReceipt',
  'eth_sendRawTransaction', 'net_version', 'web3_clientVersion',
] as const
