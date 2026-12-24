/**
 * Prints database activity for PAYLOAD_DEBUG. Queries, documents and replies hold credentials and personal
 * data, so production logs only name the operation and how long it took.
 */
export const logDatabaseActivity = (
  event: string,
  operation: Record<string, string | number | undefined>,
  contents: object,
): void => {
  console.log(
    `[mongo] ${event}`,
    process.env.NODE_ENV === 'production' ? operation : { ...operation, ...contents },
  )
}
