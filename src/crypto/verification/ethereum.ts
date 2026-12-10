import { normalizeEthereumAddress } from '../ethereum'
import { withEthereumProvider } from '../ethereumProvider'
import { getEthereumBaseConfig } from '../env'
import { hasHashBeenUsed } from '../hash'
import { decimalToUnits } from '../math'
import { hasMatchingOrderReferenceHex } from './orderReference'
import type { VerifyNativeTransferTransactionInput, VerifyTransactionResult } from '../types'

const getEthereumTransactionPayload = (tx: unknown): string | null => {
  if (!tx || typeof tx !== 'object') {
    return null
  }

  const payload = tx as { data?: unknown; input?: unknown }
  const candidate = payload.input ?? payload.data

  return typeof candidate === 'string' ? candidate : null
}

export const verifyEthereumNativeTransfer = async (
  input: VerifyNativeTransferTransactionInput,
): Promise<VerifyTransactionResult> => {
  try {
    if (
      await hasHashBeenUsed({
        chain: 'ethereum',
        orderId: input.orderId,
        transactionHash: input.transactionHash,
      })
    ) {
      return {
        chain: 'ethereum',
        ok: false,
        transactionHash: input.transactionHash,
        error: 'Transaction hash has already been used by another order.',
      }
    }

    const config = getEthereumBaseConfig()
    const [tx, receipt] = await withEthereumProvider((provider) =>
      Promise.all([
        provider.getTransaction(input.transactionHash),
        provider.getTransactionReceipt(input.transactionHash),
      ]),
    )

    if (!tx || !receipt) {
      return {
        chain: 'ethereum',
        ok: false,
        transactionHash: input.transactionHash,
        error: 'Transaction was not found.',
      }
    }

    if (
      !hasMatchingOrderReferenceHex({
        actual: getEthereumTransactionPayload(tx),
        orderId: input.orderId,
      })
    ) {
      return {
        chain: 'ethereum',
        ok: false,
        transactionHash: input.transactionHash,
        error: 'Transaction is missing the required order ID payload.',
      }
    }

    if (receipt.status !== 1) {
      return {
        chain: 'ethereum',
        ok: false,
        transactionHash: input.transactionHash,
        error: 'Transaction failed on-chain.',
      }
    }

    if (!tx.to) {
      return {
        chain: 'ethereum',
        ok: false,
        transactionHash: input.transactionHash,
        error: 'Transaction does not have a direct recipient (contract creation or internal flow).',
      }
    }

    const expectedRecipient = normalizeEthereumAddress(input.recipientAddress)
    const actualRecipient = normalizeEthereumAddress(tx.to)
    if (expectedRecipient !== actualRecipient) {
      return {
        chain: 'ethereum',
        ok: false,
        transactionHash: input.transactionHash,
        error: 'Transaction recipient does not match.',
      }
    }

    const expectedAmountWei = decimalToUnits(input.expectedAmount, config.nativeDecimals)
    const actualAmountWei = BigInt(tx.value.toString())
    if (actualAmountWei !== expectedAmountWei) {
      return {
        chain: 'ethereum',
        ok: false,
        transactionHash: input.transactionHash,
        error: 'Transaction amount does not match.',
      }
    }

    const [block, finalized] = await withEthereumProvider((provider) =>
      Promise.all([provider.getBlock(receipt.blockNumber), provider.getBlock('finalized')]),
    )
    if (
      !block ||
      !finalized ||
      receipt.blockNumber > finalized.number ||
      block.hash !== receipt.blockHash
    ) {
      return {
        chain: 'ethereum',
        ok: false,
        transactionHash: input.transactionHash,
        error: 'Awaiting finalized Ethereum confirmation.',
      }
    }
    const observedTimestampMs = block.timestamp * 1000

    if (observedTimestampMs < input.minTimestampMs) {
      return {
        chain: 'ethereum',
        ok: false,
        transactionHash: input.transactionHash,
        observedTimestampMs,
        error: 'Transaction is older than the required minimum timestamp.',
      }
    }

    return {
      chain: 'ethereum',
      ok: true,
      transactionHash: input.transactionHash,
      observedTimestampMs,
    }
  } catch (error) {
    // RPC failures can carry provider details, so they stay in the server log.
    console.error('[crypto] Ethereum payment verification failed', error)
    return {
      chain: 'ethereum',
      ok: false,
      transactionHash: input.transactionHash,
      error: 'The Ethereum network could not be checked right now. Retry shortly.',
    }
  }
}
