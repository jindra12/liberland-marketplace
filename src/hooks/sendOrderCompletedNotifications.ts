import type { CollectionAfterChangeHook, PayloadRequest } from 'payload'

import { getOrderedProducts } from '@/commerce/utils'
import type { Company, Order, Product } from '@/payload-types'
import { toStringID } from '@/utilities/toStringID'
import { buildNotificationEmail, sendNotificationEmails } from './notificationEmails'

type OrderDoc = {
  amount?: number | null
  company?: string | Company | null
  customerEmail?: string | null
  id: string
  items?: Order['items']
  paymentTargets?: Order['paymentTargets']
  status?: string | null
}

const isCompletedOrder = ({
  doc,
  operation,
  previousDoc,
}: {
  doc: OrderDoc
  operation: string
  previousDoc?: OrderDoc
}): boolean => {
  if (doc.status !== 'completed') {
    return false
  }

  if (operation === 'create') {
    return true
  }

  return previousDoc?.status !== 'completed'
}

const getCompanyEmail = async ({
  company,
  req,
}: {
  company: string | Company | null | undefined
  req: Parameters<CollectionAfterChangeHook>[0]['req']
}): Promise<string | null> => {
  if (!company) {
    return null
  }

  if (typeof company === 'object') {
    return typeof company.email === 'string' && company.email.length > 0 ? company.email : null
  }

  // Read by the server, not as the buyer: a seller whose company is no longer public is still notified.
  const companyDoc = await req.payload.db.findOne<Company>({
    collection: 'companies',
    where: { id: { equals: company } },
    req,
  })

  return companyDoc?.email || null
}

const getOrderNotificationRecipients = async ({
  order,
  req,
}: {
  order: OrderDoc
  req: Parameters<CollectionAfterChangeHook>[0]['req']
}): Promise<string[]> => {
  const productIDs = Array.from((await getOrderedProducts(order, req)).keys())

  const companyEmails = await Promise.allSettled(
    productIDs.map(async (productID) => {
      // The order was paid, so its seller is notified even when the product has been unpublished since.
      const product = await req.payload.db.findOne<Product>({
        collection: 'products',
        where: { id: { equals: productID } },
        req,
      })

      return getCompanyEmail({
        company: toStringID(product?.company),
        req,
      })
    }),
  )
  // One seller without a readable address must not keep the buyer and the other sellers uninformed.
  companyEmails.forEach((lookup) => {
    if (lookup.status === 'rejected') {
      req.payload.logger.error(lookup.reason, `No seller address for order ${order.id}`)
    }
  })

  return Array.from(new Set(
    [
      ...companyEmails.map((lookup) => (lookup.status === 'fulfilled' ? lookup.value : null)),
      order.customerEmail,
    ].filter((email): email is string => Boolean(email)),
  ))
}

/** Tells the sellers and the buyer. Call it once, for the change that completed the order. */
export const sendOrderCompletedEmails = async (order: OrderDoc, req: PayloadRequest) => {
  const recipients = await getOrderNotificationRecipients({
    order,
    req,
  })

  if (recipients.length === 0) {
    return
  }

  const amount = typeof order.amount === 'number' ? (order.amount / 100).toFixed(2) : 'unknown'
  const content = await buildNotificationEmail({
    details: [
      {
        label: 'Order ID',
        value: order.id,
      },
      {
        label: 'Status',
        value: 'completed',
      },
      {
        label: 'Amount',
        value: amount,
      },
    ],
    intro:
      recipients.length > 0 && typeof order.customerEmail === 'string'
        ? 'A crypto payment was verified and the order was marked as completed.'
        : 'A crypto payment was verified for an order associated with your company.',
    title: 'Order verified',
  })

  await sendNotificationEmails({
    content,
    recipients,
    req,
    subject: `Order verified: ${order.id}`,
  })
}

export const sendOrderCompletedNotifications: CollectionAfterChangeHook = async ({
  doc,
  operation,
  previousDoc,
  req,
}) => {
  const order = doc as OrderDoc

  if (isCompletedOrder({ doc: order, operation, previousDoc: previousDoc as OrderDoc })) {
    await sendOrderCompletedEmails(order, req)
  }

  return doc
}
