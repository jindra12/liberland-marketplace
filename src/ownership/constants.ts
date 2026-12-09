/** Listings that hang off a company and carry their own `createdBy` owner. */
export const COMPANY_CHILD_COLLECTIONS = ['products', 'jobs', 'startups'] as const
export const OWNED_COLLECTIONS = new Set<string>(['companies', ...COMPANY_CHILD_COLLECTIONS])
