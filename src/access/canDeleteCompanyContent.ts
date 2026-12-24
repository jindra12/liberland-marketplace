import type { Access } from 'payload'

import { onlyOwnDocsOrAdminFilter } from './onlyOwnDocsOrAdmin'

/**
 * Posts and comments appear in a company's name, so its current owner can take them down as well as
 * their author. Editing stays with the author, whose name is on the text.
 */
export const canDeleteCompanyContent: Access = ({ req }) => {
  const own = onlyOwnDocsOrAdminFilter({ user: req.user })
  return typeof own === 'boolean' ? own : { or: [own, { 'company.createdBy': own.createdBy }] }
}
