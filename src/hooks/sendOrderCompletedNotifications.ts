import type { CollectionAfterChangeHook } from 'payload'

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

  const companyDoc = await req.payload.findByID({
    collection: 'companies',
    depth: 0,
    id: company,
    overrideAccess: false,
    req,
  })

  return typeof companyDoc.email === 'string' && companyDoc.email.length > 0 ? companyDoc.email : null
}

const getOrderNotificationRecipients = async ({
  order,
  req,
}: {
  order: OrderDoc
  req: Parameters<CollectionAfterChangeHook>[0]['req']
}): Promise<string[]> => {
  const productIDs = Array.from((await getOrderedProducts(order, req)).keys())

  const companyEmails = await Promise.all(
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

  return Array.from(new Set(
    [...companyEmails, order.customerEmail].filter((email): email is string => Boolean(email)),
  ))
}

export const sendOrderCompletedNotifications: CollectionAfterChangeHook = async ({
  doc,
  operation,
  previousDoc,
  req,
}) => {
  const order = doc as OrderDoc

  if (!isCompletedOrder({ doc: order, operation, previousDoc: previousDoc as OrderDoc })) {
    return doc
  }

  const recipients = await getOrderNotificationRecipients({
    order,
    req,
  })

  if (recipients.length === 0) {
    return doc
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

  return doc
}
