export type ConcurrencyLimit = {
  /** Tasks that run at the same time for all callers together. */
  running: number
  /** Tasks that run at the same time for one caller. */
  runningPerCaller: number
  /** Tasks that one caller may have waiting for a turn. */
  waitingPerCaller: number
}

export type WaitingTask = { caller: string; start: () => void }
