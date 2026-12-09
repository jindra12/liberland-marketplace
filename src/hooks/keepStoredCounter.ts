import type { FieldHook } from 'payload'

/**
 * Counters such as `likeCount` are changed in place in the database (`$inc` or a direct write) and
 * never through an editorial save. On collections with drafts, Payload builds an update from the
 * latest version, which still holds the counter from the previous save, so writing the field back
 * would undo every like since then. Leaving it out of the update keeps the stored value.
 */
export const keepStoredCounter: FieldHook = ({ field, operation, siblingData }) => {
  if (operation === 'update' && field.name) {
    delete siblingData[field.name]
  }

  return undefined
}
