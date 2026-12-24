export type ActionQuota = {
  /** Unique name of the limited action; it separates this quota from every other one. */
  action: string
  points: number
  durationSeconds: number
}
