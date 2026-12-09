import type { Access, Where } from 'payload'

const publishedOnly: Where = {
  _status: { equals: 'published' },
}

/**
 * Anyone can read published products. Drafts (new products and unpublished ones) are only readable by
 * their seller, through the company they own or as the product's creator, and by administrators.
 */
export const publishedOrOwnProductsOrAdmin: Access = ({ req: { user } }) => {
  if (user?.role?.includes('admin')) {
    return true
  }

  if (!user?.id) {
    return publishedOnly
  }

  return {
    or: [
      publishedOnly,
      { 'company.createdBy': { equals: user.id } },
      { createdBy: { equals: user.id } },
    ],
  }
}
