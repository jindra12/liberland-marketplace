import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-mongodb'

const LOG_PREFIX = '[migration:backfill_company_is_private]'

/** Companies imported straight into the database never got `isPrivate`, so filters for public
 * companies skipped them and their products could not be saved ("Company invalid"). */
export const up = async ({ payload, session }: MigrateUpArgs) => {
  const companies = payload.db.collections.companies?.collection
  const versions = payload.db.versions.companies?.collection

  if (!companies || !versions) {
    throw new Error('companies collections are not available in Mongo adapter.')
  }

  const main = await companies.updateMany(
    { isPrivate: null },
    { $set: { isPrivate: false } },
    { session },
  )
  const history = await versions.updateMany(
    { 'version.isPrivate': null },
    { $set: { 'version.isPrivate': false } },
    { session },
  )

  payload.logger.info(
    `${LOG_PREFIX} Set isPrivate to false on ${main.modifiedCount} companies and ${history.modifiedCount} company versions.`,
  )
}

export const down = async ({ payload }: MigrateDownArgs) => {
  // A missing value already meant public, so there is nothing to restore.
  payload.logger.info(`${LOG_PREFIX} Nothing to undo.`)
}
