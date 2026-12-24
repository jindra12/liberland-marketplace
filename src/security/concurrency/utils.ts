import { APIError } from 'payload'

import { PUBLIC_TRANSFER_LIMIT, PUBLIC_TRANSFER_RETRY_SECONDS } from '@/security/constants'
import type { ConcurrencyLimit, WaitingTask } from './types'

/**
 * Build a runner that keeps the number of simultaneous tasks bounded, in total and per caller. Further tasks wait for
 * their turn, and a caller with too many waiting gets a 429.
 */
export const createConcurrencyLimit = (limit: ConcurrencyLimit) => {
  const running: string[] = []
  const waiting: WaitingTask[] = []

  const countFor = (caller: string): number => running.filter((entry) => entry === caller).length
  const canStart = (caller: string): boolean =>
    running.length < limit.running && countFor(caller) < limit.runningPerCaller

  /** The caller with the least work in progress goes first, so nobody waits behind someone else's whole queue. */
  const startNext = (): void => {
    const next = waiting
      .filter((task) => canStart(task.caller))
      .reduce<WaitingTask | null>(
        (first, task) =>
          first && countFor(first.caller) <= countFor(task.caller) ? first : task,
        null,
      )
    if (next) {
      waiting.splice(waiting.indexOf(next), 1)
      running.push(next.caller)
      next.start()
    }
  }

  const waitForTurn = (caller: string): Promise<void> => {
    if (canStart(caller)) {
      running.push(caller)
      return Promise.resolve()
    }
    if (waiting.filter((task) => task.caller === caller).length >= limit.waitingPerCaller) {
      throw new APIError(
        'Too many of your downloads and uploads are already waiting. Let some finish, then retry.',
        429,
        { retryAfter: PUBLIC_TRANSFER_RETRY_SECONDS },
        true,
      )
    }
    return new Promise((resolve) => {
      waiting.push({ caller, start: resolve })
    })
  }

  return async <Result>(caller: string, task: () => Promise<Result>): Promise<Result> => {
    await waitForTurn(caller)
    try {
      return await task()
    } finally {
      running.splice(running.indexOf(caller), 1)
      startNext()
    }
  }
}

/** Shared by everything that downloads or stores a file because a signed-in caller asked for it. */
export const runPublicTransfer = createConcurrencyLimit(PUBLIC_TRANSFER_LIMIT)
