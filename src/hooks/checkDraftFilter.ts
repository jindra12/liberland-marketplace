import { type CollectionBeforeOperationHook, validateQueryPaths } from 'payload'

/** Applies the read rules of related documents to filters on drafts, as Payload does for published ones. */
export const checkDraftFilter: CollectionBeforeOperationHook = async ({
  args,
  collection,
  overrideAccess,
  req,
}) => {
  if (!overrideAccess && 'where' in args && args.where && 'draft' in args && args.draft) {
    // Payload checks a copy of a drafts filter. This call adds the related read rules to the filter that runs.
    await validateQueryPaths({
      collectionConfig: collection,
      overrideAccess: false,
      req,
      where: args.where,
    })
  }
}
