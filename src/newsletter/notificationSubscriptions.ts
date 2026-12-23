import { createHash } from 'node:crypto'

import { APIError } from 'payload'
import type { PayloadRequest } from 'payload'

import type { NotificationSubscription, Subscriber, User } from '@/payload-types'
import {
  NEWSLETTER_SUBSCRIBERS_SLUG,
  NOTIFICATION_SUBSCRIPTIONS_SLUG,
  NOTIFICATION_TARGET_QUERY_TYPES,
  type NotificationTargetCollection,
} from '@/newsletter/constants'
import { getFrontendURL } from '@/utilities/getURL'

type NotificationSubscriptionRecipient = {
  email: string
}

const USERS_COLLECTION_SLUG = 'users'

export const normalizeNotificationEmail = (email: string): string => email.toLowerCase()

export const encodeServerUrlSegment = (value: string): string =>
  Buffer.from(value, 'utf8').toString('hex')

export const getCurrentUserNotificationEmail = (req: PayloadRequest): string | null => {
  const email = req.user?.email

  if (!email) {
    return null
  }

  return normalizeNotificationEmail(email)
}

export const buildNotificationSubscriptionDocumentID = ({
  email,
  targetCollection,
  targetID,
}: {
  email: string
  targetCollection: NotificationTargetCollection
  targetID: string
}): string =>
  createHash('sha256')
    .update(`${normalizeNotificationEmail(email)}::${targetCollection}::${targetID}`)
    .digest('hex')

export const buildNotificationSubscriptionUnsubscribeURL = ({
  targetCollection,
  targetID,
  serverUrl,
}: {
  targetCollection: NotificationTargetCollection
  targetID: string
  serverUrl: string
}): string => {
  const unsubscribeURL = new URL('/unsubscribe', getFrontendURL())

  unsubscribeURL.searchParams.set('type', NOTIFICATION_TARGET_QUERY_TYPES[targetCollection])
  unsubscribeURL.searchParams.set('id', targetID)
  unsubscribeURL.searchParams.set('serverUrl', encodeServerUrlSegment(serverUrl))

  return unsubscribeURL.toString()
}

export const ensureNotificationTargetExists = async ({
  req,
  targetCollection,
  targetID,
}: {
  req: PayloadRequest
  targetCollection: NotificationTargetCollection
  targetID: string
}): Promise<void> => {
  try {
    await req.payload.findByID({
      collection: targetCollection,
      depth: 0,
      id: targetID,
      overrideAccess: false,
      req,
    })
  } catch {
    throw new APIError('Notification target not found.', 404)
  }
}

export const findLinkedUserByEmail = async ({
  email,
  req,
}: {
  email: string
  req: PayloadRequest
}): Promise<User | null> => {
  const result = await req.payload.find({
    collection: USERS_COLLECTION_SLUG,
    depth: 0,
    limit: 1,
    overrideAccess: true,
    req,
    where: {
      email: {
        equals: normalizeNotificationEmail(email),
      },
    },
  })

  return (result.docs[0] ?? null) as User | null
}

const findSubscriberByEmail = async ({
  email,
  req,
}: {
  email: string
  req: PayloadRequest
}): Promise<Subscriber | null> => {
  const result = await req.payload.find({
    collection: NEWSLETTER_SUBSCRIBERS_SLUG,
    depth: 0,
    limit: 1,
    overrideAccess: true,
    req,
    where: {
      email: {
        equals: normalizeNotificationEmail(email),
      },
    },
  })

  return (result.docs[0] ?? null) as Subscriber | null
}

export const ensureNotificationSubscriber = async ({
  email,
  req,
}: {
  email: string
  req: PayloadRequest
}): Promise<Subscriber> => {
  const normalizedEmail = normalizeNotificationEmail(email)
  const existingSubscriber = await findSubscriberByEmail({ email: normalizedEmail, req })

  if (!existingSubscriber) {
    return req.payload.create({
      collection: NEWSLETTER_SUBSCRIBERS_SLUG,
      data: {
        email: normalizedEmail,
        isActive: true,
      },
      draft: false,
      overrideAccess: true,
      req,
    }) as Promise<Subscriber>
  }

  if (!existingSubscriber.isActive) {
    return req.payload.update({
      collection: NEWSLETTER_SUBSCRIBERS_SLUG,
      id: existingSubscriber.id,
      data: {
        isActive: true,
      },
      overrideAccess: true,
      req,
    }) as Promise<Subscriber>
  }

  return existingSubscriber
}

export const getNotificationSubscriptionByID = async ({
  id,
  req,
}: {
  id: string
  req: PayloadRequest
}): Promise<NotificationSubscription | null> => {
  const result = await req.payloadDataLoader.find({
    collection: NOTIFICATION_SUBSCRIPTIONS_SLUG,
    depth: 0,
    limit: 1,
    where: { id: { equals: id } },
    overrideAccess: true,
    req,
  })
  return result.docs[0] || null
}

type SubscriptionRequestContext = {
  subscribedNotificationIDs?: { email: string; ids: Promise<Set<string>> }
}

const getSubscriptionRequestContext = (req: PayloadRequest): SubscriptionRequestContext => {
  if (!req.context || typeof req.context !== 'object') {
    req.context = {}
  }

  return req.context as SubscriptionRequestContext
}

/**
 * The IDs of all the reader's subscriptions, read once per request. `isSubscribed` is on every company, tribe, job,
 * venture and product, including the ones populated inside other lists, so one lookup per document added up.
 */
const getSubscribedNotificationIDs = (req: PayloadRequest, email: string): Promise<Set<string>> => {
  const context = getSubscriptionRequestContext(req)
  if (context.subscribedNotificationIDs?.email === email) {
    return context.subscribedNotificationIDs.ids
  }

  const ids = req.payload
    .find({
      collection: NOTIFICATION_SUBSCRIPTIONS_SLUG,
      depth: 0,
      overrideAccess: true,
      pagination: false,
      req,
      select: { targetID: true },
      where: { email: { equals: email } },
    })
    .then((result) => new Set(result.docs.map((doc) => String(doc.id))))
  context.subscribedNotificationIDs = { email, ids }
  return ids
}

/** Subscribing or unsubscribing in a request makes later reads in that request look the subscriptions up again. */
export const clearCachedSubscribedNotificationIDs = (req: PayloadRequest) => {
  delete getSubscriptionRequestContext(req).subscribedNotificationIDs
}

export const isCurrentUserSubscribedToTarget = async ({
  req,
  targetCollection,
  targetID,
}: {
  req: PayloadRequest
  targetCollection: NotificationTargetCollection
  targetID: string
}): Promise<boolean> => {
  const email = getCurrentUserNotificationEmail(req)

  if (!email) {
    return false
  }

  const subscribedIDs = await getSubscribedNotificationIDs(req, email)

  return subscribedIDs.has(
    buildNotificationSubscriptionDocumentID({
      email,
      targetCollection,
      targetID,
    }),
  )
}

export const getNotificationRecipientsForTarget = async ({
  req,
  targetCollection,
  targetID,
}: {
  req: PayloadRequest
  targetCollection: NotificationTargetCollection
  targetID: string
}): Promise<NotificationSubscriptionRecipient[]> => {
  const subscriptions = await req.payload.find({
    collection: NOTIFICATION_SUBSCRIPTIONS_SLUG,
    depth: 0,
    limit: 1000,
    pagination: false,
    overrideAccess: true,
    req,
    where: {
      and: [
        {
          targetCollection: {
            equals: targetCollection,
          },
        },
        {
          targetID: {
            equals: targetID,
          },
        },
      ],
    },
  })

  if (subscriptions.docs.length === 0) {
    return []
  }

  const subscriberIDs = subscriptions.docs.map((subscription) => String(subscription.subscriber))

  const subscribers = await req.payload.find({
    collection: NEWSLETTER_SUBSCRIBERS_SLUG,
    depth: 0,
    limit: subscriberIDs.length || 1,
    overrideAccess: true,
    req,
    where: {
      and: [
        {
          id: {
            in: subscriberIDs,
          },
        },
        {
          isActive: {
            equals: true,
          },
        },
      ],
    },
  })

  const activeSubscriberIDs = new Set(subscribers.docs.map((subscriber) => String(subscriber.id)))

  return subscriptions.docs
    .filter(
      (
        subscription,
      ): subscription is typeof subscription & {
        email: string
      } =>
        activeSubscriberIDs.has(String(subscription.subscriber)) &&
        typeof subscription.email === 'string',
    )
    .map((subscription) => ({
      email: subscription.email,
    }))
}

export const getNotificationSubscriberCountForTarget = async ({
  req,
  targetCollection,
  targetID,
}: {
  req: PayloadRequest
  targetCollection: NotificationTargetCollection
  targetID: string
}): Promise<number> => {
  const result = await req.payload.count({
    collection: NOTIFICATION_SUBSCRIPTIONS_SLUG,
    overrideAccess: true,
    req,
    where: {
      and: [
        {
          targetCollection: {
            equals: targetCollection,
          },
        },
        {
          targetID: {
            equals: targetID,
          },
        },
      ],
    },
  })

  return result.totalDocs
}
