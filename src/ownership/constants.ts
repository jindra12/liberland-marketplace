/** Listings that hang off a company and carry their own `createdBy` owner. */
export const COMPANY_CHILD_COLLECTIONS = ['products', 'jobs', 'startups'] as const
/**
 * Published in a company's name, but written by a person: a transfer leaves the author in `createdBy`.
 * The company's current owner can remove them, and only an author who still owns it can edit them.
 */
export const COMPANY_CONTENT_COLLECTIONS = new Set<string>(['posts', 'comments'])
export const OWNED_COLLECTIONS = new Set<string>(['companies', ...COMPANY_CHILD_COLLECTIONS])
