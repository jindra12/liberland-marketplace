import {
  Connection,
  LAMPORTS_PER_SOL,
  Message,
  PublicKey,
  SystemProgram,
  type LoadedAddresses,
} from '@solana/web3.js'
import BigNumber from 'bignumber.js'

type SolanaTransaction = NonNullable<Awaited<ReturnType<Connection['getTransaction']>>>

type SystemTransfer = {
  /** Accounts the sender attached after the source and the destination. */
  extraKeys: PublicKey[]
  lamports: BigNumber
}

/** A System Program transfer is a little-endian u32 tag followed by a u64 amount in lamports. */
const SYSTEM_TRANSFER_TAG = 2
const SYSTEM_TRANSFER_LENGTH = 12

const EMPTY_LOADED_ADDRESSES: LoadedAddresses = {
  writable: [],
  readonly: [],
}

const getAccountKeys = (transaction: SolanaTransaction): PublicKey[] => {
  const message = transaction.transaction.message
  return message.version === 'legacy'
    ? message.accountKeys
    : message
        .getAccountKeys({
          accountKeysFromLookups: transaction.meta?.loadedAddresses ?? EMPTY_LOADED_ADDRESSES,
        })
        .keySegments()
        .flat()
}

/** Every SOL transfer to the recipient, including the ones a smart wallet makes on the payer's behalf. */
const getTransfersToRecipient = (
  transaction: SolanaTransaction,
  accountKeys: PublicKey[],
  recipient: PublicKey,
): SystemTransfer[] => {
  const message = transaction.transaction.message
  const innerInstructions = new Message({
    accountKeys,
    header: message.header,
    instructions: (transaction.meta?.innerInstructions ?? []).flatMap(
      (inner) => inner.instructions,
    ),
    recentBlockhash: message.recentBlockhash,
  }).compiledInstructions
  return [...message.compiledInstructions, ...innerInstructions].flatMap((instruction) => {
    const data = Buffer.from(instruction.data)
    const [, destination, ...extraKeys] = instruction.accountKeyIndexes.map(
      (index) => accountKeys[index],
    )
    if (
      !accountKeys[instruction.programIdIndex].equals(SystemProgram.programId) ||
      data.length !== SYSTEM_TRANSFER_LENGTH ||
      data.readUInt32LE(0) !== SYSTEM_TRANSFER_TAG ||
      !destination?.equals(recipient)
    ) {
      return []
    }
    return [{ extraKeys, lamports: new BigNumber(data.readBigUInt64LE(4).toString()) }]
  })
}

/**
 * Checks that the transfers made for this order cover its amount. A transfer belongs to an order when
 * the order's reference is attached to it. Accounts that cannot be a reference (signers, programs, the
 * recipient) are ignored, so extra instructions and accounts a wallet adds do not matter.
 */
export const getSolanaReferenceError = ({
  expectedAmount,
  recipient,
  reference,
  transaction,
}: {
  expectedAmount: number | string
  recipient: PublicKey
  reference: PublicKey
  transaction: SolanaTransaction
}): string | null => {
  const accountKeys = getAccountKeys(transaction)
  const message = transaction.transaction.message
  const knownKeys = new Set([
    recipient.toBase58(),
    reference.toBase58(),
    ...accountKeys.slice(0, message.header.numRequiredSignatures).map((key) => key.toBase58()),
    ...message.compiledInstructions.map((instruction) =>
      accountKeys[instruction.programIdIndex].toBase58(),
    ),
  ])
  const referenced = getTransfersToRecipient(transaction, accountKeys, recipient).filter(
    (transfer) => transfer.extraKeys.some((key) => key.equals(reference)),
  )
  if (!referenced.length) {
    return 'Transaction is missing the required order reference key.'
  }
  const paid = referenced
    .filter((transfer) => transfer.extraKeys.every((key) => knownKeys.has(key.toBase58())))
    .reduce((total, transfer) => total.plus(transfer.lamports), new BigNumber(0))
  return paid.gte(new BigNumber(String(expectedAmount)).times(LAMPORTS_PER_SOL))
    ? null
    : 'The transfer that carries only this order reference does not cover the order amount.'
}
