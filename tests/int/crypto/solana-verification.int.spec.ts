// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  MockValidateTransferError,
  mockGetSolanaBaseConfig,
  mockGetTransaction,
  mockHasHashBeenUsed,
  mockValidateTransfer,
} = vi.hoisted(() => {
  class MockValidateTransferError extends Error {}

  return {
    MockValidateTransferError,
    mockGetTransaction: vi.fn(),
    mockValidateTransfer: vi.fn(),
    mockHasHashBeenUsed: vi.fn(),
    mockGetSolanaBaseConfig: vi.fn(() => ({
      rpcUrl: 'https://rpc.solana.example',
      nativeSymbol: 'SOL' as const,
      stableSymbol: 'USDC' as const,
    })),
  }
})

vi.mock('@solana/pay', () => ({
  validateTransfer: mockValidateTransfer,
  ValidateTransferError: MockValidateTransferError,
}))

vi.mock('@/crypto/hash', () => ({
  hasHashBeenUsed: mockHasHashBeenUsed,
}))

vi.mock('@/crypto/env', () => ({
  getSolanaBaseConfig: mockGetSolanaBaseConfig,
}))

import { validateTransfer } from '@solana/pay'
import {
  Connection,
  Keypair,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js'
import { getSolanaOrderReference } from '@/crypto/verification/solanaReference'
import { verifySolanaPayTransaction } from '@/crypto/verification/solanaPay'

const payer = Keypair.fromSeed(new Uint8Array(32).fill(1)).publicKey
const recipient = Keypair.fromSeed(new Uint8Array(32).fill(2)).publicKey
const walletGuard = Keypair.fromSeed(new Uint8Array(32).fill(3)).publicKey

const BASE_INPUT = {
  chain: 'solana' as const,
  expectedAmount: '1.23',
  minTimestampMs: 1_700_000_000_000,
  orderId: 'order-123',
  recipientAddress: recipient.toBase58(),
  transactionHash: 'sol-tx-hash',
}

/** The transfer the checkout builds, followed by an instruction the wallet appended. */
const createMessage = (withReference: boolean) => {
  const transfer = SystemProgram.transfer({
    fromPubkey: payer,
    toPubkey: recipient,
    lamports: 1_230_000_000,
  })
  if (withReference) {
    transfer.keys.push({
      pubkey: getSolanaOrderReference(BASE_INPUT.orderId),
      isSigner: false,
      isWritable: false,
    })
  }
  const appended = new TransactionInstruction({
    programId: walletGuard,
    keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
  })
  return new Transaction({
    feePayer: payer,
    recentBlockhash: SystemProgram.programId.toBase58(),
  })
    .add(transfer, appended)
    .compileMessage()
}

describe('crypto/verification/solanaPay', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockHasHashBeenUsed.mockResolvedValue(false)
    mockValidateTransfer.mockResolvedValue({})
    vi.spyOn(Connection.prototype, 'getTransaction').mockImplementation(mockGetTransaction)
    mockGetTransaction.mockResolvedValue({
      blockTime: 1_700_000_100,
      meta: {},
      transaction: { message: createMessage(true) },
    })
  })

  it('does not pass reference into validateTransfer and still verifies the order reference on the transfer', async () => {
    mockValidateTransfer.mockImplementation(
      async (_connection, _signature, fields: Record<string, unknown>) => {
        if (fields.reference) {
          throw new MockValidateTransferError('invalid instruction; programId is not SystemProgram')
        }
        return {}
      },
    )

    const result = await verifySolanaPayTransaction(BASE_INPUT)

    expect(result.ok).toBe(true)
    const fields = vi.mocked(validateTransfer).mock.calls[0]?.[2] as unknown as {
      reference?: unknown
    }
    expect(fields).toBeDefined()
    expect(fields.reference).toBeUndefined()
  })

  it('fails when transaction does not include the order reference key', async () => {
    mockGetTransaction.mockResolvedValue({
      blockTime: 1_700_000_100,
      meta: {},
      transaction: { message: createMessage(false) },
    })

    const result = await verifySolanaPayTransaction(BASE_INPUT)

    expect(result.ok).toBe(false)
    expect(result.error).toBe('Transaction is missing the required order reference key.')
  })
})
