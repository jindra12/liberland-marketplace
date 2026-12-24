import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  type CompiledInnerInstruction,
  type PublicKey,
  type TransactionResponse,
} from '@solana/web3.js'
import { getSolanaOrderReference } from '@/crypto/verification/solanaReference'
import { verifySolanaPayTransaction } from '@/crypto/verification/solanaPay'

vi.mock('@/crypto/hash', () => ({ hasHashBeenUsed: async () => false }))

const createKey = (seed: number) => Keypair.fromSeed(new Uint8Array(32).fill(seed)).publicKey
const payer = createKey(1)
const recipient = createKey(2)
const walletProgram = createKey(3)
const orderReference = getSolanaOrderReference('order')
const otherReference = getSolanaOrderReference('another-order')

const createTransfer = (sol: number, extraKeys: PublicKey[]) => {
  const transfer = SystemProgram.transfer({
    fromPubkey: payer,
    toPubkey: recipient,
    lamports: sol * LAMPORTS_PER_SOL,
  })
  transfer.keys.push(
    ...extraKeys.map((pubkey) => ({ pubkey, isSigner: pubkey.equals(payer), isWritable: false })),
  )
  return transfer
}

const createWalletInstruction = (keys: PublicKey[]) =>
  new TransactionInstruction({
    programId: walletProgram,
    keys: keys.map((pubkey) => ({ pubkey, isSigner: false, isWritable: true })),
  })

const verify = (
  instructions: TransactionInstruction[],
  receivedSol: number,
  innerInstructions: CompiledInnerInstruction[] = [],
) => {
  const message = new Transaction({
    feePayer: payer,
    recentBlockhash: SystemProgram.programId.toBase58(),
  })
    .add(...instructions)
    .compileMessage()
  const response: TransactionResponse = {
    slot: 1,
    blockTime: Math.floor(Date.now() / 1000),
    transaction: { message, signatures: ['1'.repeat(64)] },
    meta: {
      err: null,
      fee: 5000,
      innerInstructions,
      preBalances: message.accountKeys.map(() => 0),
      postBalances: message.accountKeys.map((key) =>
        key.equals(recipient) ? receivedSol * LAMPORTS_PER_SOL : 0,
      ),
    },
  }
  vi.spyOn(Connection.prototype, 'getTransaction').mockResolvedValue(response)
  return verifySolanaPayTransaction({
    chain: 'solana',
    expectedAmount: '1',
    minTimestampMs: 0,
    orderId: 'order',
    recipientAddress: recipient.toBase58(),
    transactionHash: '1'.repeat(64),
  })
}

describe('Solana payment order references', () => {
  beforeEach(() => vi.stubEnv('CRYPTO_SOL_RPC_URL', 'https://solana-rpc.example'))
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('accepts the checkout transfer whatever a wallet adds around it', async () => {
    await expect(
      verify(
        [
          createWalletInstruction([createKey(4)]),
          createTransfer(1, [orderReference, payer]),
          createWalletInstruction([createKey(5)]),
        ],
        1,
      ),
    ).resolves.toMatchObject({ ok: true })
  })

  it('accepts a transfer a smart wallet makes on behalf of the payer', async () => {
    const outer = createWalletInstruction([recipient, orderReference, SystemProgram.programId])
    const inner = new Transaction({
      feePayer: payer,
      recentBlockhash: SystemProgram.programId.toBase58(),
    })
      .add(outer, createTransfer(1, [orderReference]))
      .compileMessage()
    // Both messages list the same accounts in the same order, so the indexes stay valid.
    await expect(
      verify([outer], 1, [{ index: 0, instructions: [inner.instructions[1]] }]),
    ).resolves.toMatchObject({ ok: true })
  })

  it('does not count a transfer that names another order as well', async () => {
    await expect(
      verify([createTransfer(1, [orderReference, otherReference])], 1),
    ).resolves.toMatchObject({ ok: false })
  })

  it('does not count a transfer when the reference is attached to something else', async () => {
    await expect(
      verify([createWalletInstruction([orderReference, otherReference]), createTransfer(1, [])], 1),
    ).resolves.toMatchObject({ ok: false })
  })

  it('counts only the transfers made for this order', async () => {
    const both = (orderAmount: number) => [
      createTransfer(orderAmount, [orderReference]),
      createTransfer(1, [otherReference]),
    ]
    await expect(verify(both(0.5), 1.5)).resolves.toMatchObject({ ok: false })
    await expect(verify(both(1), 2)).resolves.toMatchObject({ ok: true })
  })
})
