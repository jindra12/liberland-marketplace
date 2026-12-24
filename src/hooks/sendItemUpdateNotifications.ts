import type { Company, Identity, Job, Product, Startup } from '@/payload-types'
import { createLocalReq, type CollectionAfterChangeHook, type PayloadRequest } from 'payload'

import type { NotificationTargetCollection } from '@/newsletter/constants'
import {
  buildNotificationSubscriptionUnsubscribeURL,
  getNotificationRecipientsForTarget,
} from '@/newsletter/notificationSubscriptions'
import {
  collectDocumentChanges,
  getNotificationDocumentTitle,
  renderItemUpdateEmail,
} from '@/utilities/notificationDiff'
import { getServerSideURL } from '@/utilities/getURL'
import { deliverNotificationEmail } from '@/newsletter/utils'

type NotificationTargetDoc = Company | Identity | Job | Product | Startup

/** The live document as a visitor who is not signed in reads it, whatever the caller selected. */
const readPublicDocument = async (
  collection: NotificationTargetCollection,
  id: string,
  req: PayloadRequest,
): Promise<NotificationTargetDoc | null> =>
  req.payload.findByID({
    collection,
    id,
    depth: 0,
    disableErrors: true,
    overrideAccess: false,
    req: await createLocalReq({}, req.payload),
  })

/** `previousDoc` is the latest version. When that is a draft, visitors were reading an older one. */
const readPreviousPublicDocument = async (
  collection: NotificationTargetCollection,
  id: string,
  previousDoc: NotificationTargetDoc,
  req: PayloadRequest,
): Promise<NotificationTargetDoc | null> => {
  if (!('_status' in previousDoc) || previousDoc._status !== 'draft') {
    return previousDoc
  }

  const { docs } = await req.payload.findVersions({
    collection,
    depth: 0,
    limit: 2,
    overrideAccess: true,
    pagination: false,
    req,
    sort: '-updatedAt',
    where: {
      and: [{ parent: { equals: id } }, { 'version._status': { equals: 'published' } }],
    },
  })
  // The first one is the version that was just saved.
  return docs[1]?.version ?? null
}

export const sendItemUpdateNotifications = (
  targetCollection: NotificationTargetCollection,
): CollectionAfterChangeHook<NotificationTargetDoc> => {
  return async ({ data, doc, operation, previousDoc, req }) => {
    // `doc` has no status when the caller selected other fields; the saved data always has it.
    const isDraft = [data, doc].some((saved) => '_status' in saved && saved._status === 'draft')

    if (operation !== 'update' || isDraft) {
      return doc
    }

    const recipients = await getNotificationRecipientsForTarget({
      req,
      targetCollection,
      targetID: String(doc.id),
    })

    if (recipients.length === 0) {
      return doc
    }

    const [publicDoc, previousPublicDoc] = await Promise.all([
      readPublicDocument(targetCollection, String(doc.id), req),
      readPreviousPublicDocument(targetCollection, String(doc.id), previousDoc, req),
    ])

    if (!publicDoc || !previousPublicDoc) {
      return doc
    }

    const changes = collectDocumentChanges({
      fields:
        req.payload.config.collections.find(({ slug }) => slug === targetCollection)?.fields ?? [],
      nextDoc: publicDoc,
      previousDoc: previousPublicDoc,
    })

    if (changes.length === 0) {
      return doc
    }

    const title = getNotificationDocumentTitle({
      collection: targetCollection,
      doc: publicDoc,
    })

    const deliveryResults = await Promise.allSettled(
      recipients.map(async (recipient) => {
        const email = await renderItemUpdateEmail({
          changes,
          collection: targetCollection,
          docID: String(doc.id),
          title,
          unsubscribeURL: buildNotificationSubscriptionUnsubscribeURL({
            targetCollection,
            targetID: String(doc.id),
            serverUrl: publicDoc.serverURL ?? getServerSideURL(),
          }),
        })

        return deliverNotificationEmail(req, {
          html: email.html,
          subject: `${title} just got an update!`,
          text: email.text,
          to: recipient.email,
        })
      }),
    )

    deliveryResults.forEach((result, index) => {
      if (result.status === 'rejected') {
        req.payload.logger.error(
          `Failed to send item notification email to ${recipients[index]?.email || 'recipient'}.`,
        )
      }
    })

    return doc
  }
}
