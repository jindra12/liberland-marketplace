import type { FieldAccess } from 'payload'

import { isAdminUser } from '@/access/admin'
import type { Cart } from '@/payload-types'
import { toStringID } from '@/utilities/toStringID'

/** A cart without a customer can be claimed for one's own account, never for someone else's. */
export const canSetCartCustomer: FieldAccess<Cart, Cart> = ({ data, doc, req }) => {
  const userID = toStringID(req.user)
  return (
    isAdminUser(req.user) ||
    [data?.customer, doc?.customer].every(
      (customer) => !customer || (userID !== null && toStringID(customer) === userID),
    )
  )
}
