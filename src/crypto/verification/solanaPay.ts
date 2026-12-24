import BigNumber from 'bignumber.js'
import { validateTransfer, ValidateTransferError } from '@solana/pay'
import { Connection, PublicKey } from '@solana/web3.js'
import { getSolanaBaseConfig } from '../env'
import { hasHashBeenUsed } from '../hash'
import type { VerifySolanaPayTransactionInput, VerifyTransactionResult } from '../types'
import { getSolanaOrderReference } from './solanaReference'
import { getSolanaReferenceError } from './solanaTransfers'

const resolveTimestampMs = (
  txBlockTimeSeconds?: number | null,
  referenceBlockTimeSeconds?: number | null,
): number => {
  const seconds = txBlockTimeSeconds ?? referenceBlockTimeSeconds
  if (!seconds || seconds <= 0) {
    return 0
  }

  return seconds * 1000
}

export const verifySolanaPayTransaction = async (
  input: VerifySolanaPayTransactionInput,
): Promise<VerifyTransactionResult> => {
  try {
    const config = getSolanaBaseConfig()
    const connection = new Connection(config.rpcUrl, { commitment: 'finalized' })
    const recipient = new PublicKey(input.recipientAddress)
    const reference = getSolanaOrderReference(input.orderId)
    if (
      await hasHashBeenUsed({
        chain: 'solana',
        orderId: input.orderId,
        transactionHash: input.transactionHash,
      })
    ) {
      return {
        chain: 'solana',
        ok: false,
        transactionHash: input.transactionHash,
        error: 'Transaction hash has already been used by another order.',
      }
    }

    await validateTransfer(
      connection,
      input.transactionHash,
      {
        recipient,
        amount: new BigNumber(String(input.expectedAmount)),
      },
      { commitment: 'finalized' },
    )

    const tx = await connection.getTransaction(input.transactionHash, {
      commitment: 'finalized',
      maxSupportedTransactionVersion: 0,
    })
    if (!tx) {
      return {
        chain: 'solana',
        ok: false,
        transactionHash: input.transactionHash,
        error: 'Transaction was not found.',
      }
    }

    const referenceError = getSolanaReferenceError({
      expectedAmount: input.expectedAmount,
      recipient,
      reference,
      transaction: tx,
    })
    if (referenceError) {
      return {
        chain: 'solana',
        ok: false,
        transactionHash: input.transactionHash,
        error: referenceError,
      }
    }

    const observedTimestampMs = resolveTimestampMs(tx.blockTime)
    if (!observedTimestampMs) {
      return {
        chain: 'solana',
        ok: false,
        transactionHash: input.transactionHash,
        error: 'Could not determine transaction timestamp.',
      }
    }

    if (observedTimestampMs < input.minTimestampMs) {
      return {
        chain: 'solana',
        ok: false,
        transactionHash: input.transactionHash,
        observedTimestampMs,
        error: 'Transaction is older than the required minimum timestamp.',
      }
    }

    return {
      chain: 'solana',
      ok: true,
      transactionHash: input.transactionHash,
      observedTimestampMs,
    }
  } catch (error) {
    if (error instanceof ValidateTransferError) {
      return {
        chain: 'solana',
        ok: false,
        error: error.message,
      }
    }

    // RPC failures can carry provider details, so they stay in the server log.
    console.error('[crypto] Solana payment verification failed', error)
    return {
      chain: 'solana',
      ok: false,
      error: 'The Solana network could not be checked right now. Retry shortly.',
    }
  }
}
