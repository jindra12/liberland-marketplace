import type { MigrateDownArgs, MigrateUpArgs } from '@payloadcms/db-mongodb'

const LOG_PREFIX = '[migration:backfill_listing_type]'

/** Products saved before rents and events existed have no `listingType`. They read back as "product" (the
 * field's default), but a `listingType equals product` filter, as MCP agents send it, matched none of them. */
export const up = async ({ payload, session }: MigrateUpArgs) => {
  const products = payload.db.collections.products?.collection
  const versions = payload.db.versions.products?.collection

  if (!products || !versions) {
    throw new Error('products collections are not available in Mongo adapter.')
  }

  const main = await products.updateMany(
    { listingType: null },
    { $set: { listingType: 'product' } },
    { session },
  )
  const history = await versions.updateMany(
    { 'version.listingType': null },
    { $set: { 'version.listingType': 'product' } },
    { session },
  )

  payload.logger.info(
    `${LOG_PREFIX} Set listingType to product on ${main.modifiedCount} products and ${history.modifiedCount} product versions.`,
  )
}

export const down = async ({ payload }: MigrateDownArgs) => {
  // A missing value already read as "product", so there is nothing to restore.
  payload.logger.info(`${LOG_PREFIX} Nothing to undo.`)
}
