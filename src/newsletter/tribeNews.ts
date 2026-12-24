import type { PayloadRequest } from 'payload'
import { RateLimiterMemory } from 'rate-limiter-flexible'

import { isAdminUser } from '@/access/admin'
import { buildNotificationEmail, queueNotificationEmails } from '@/hooks/notificationEmails'
import { countUse } from '@/security/quota/count'
import { buildFrontendDocumentURL } from '@/utilities/notificationDiff'
import {
  TRIBE_NEWS_MAILS_PER_AUTHOR,
  TRIBE_NEWS_MAILS_PER_TRIBE,
  TRIBE_NEWS_WINDOW_SECONDS,
} from './constants'

type TribeSummary = {
  id: string
  name: string
  recipients: string[]
  unsubscribeURL: string
}

const authorMails = new RateLimiterMemory({
  keyPrefix: 'tribe-news-author',
  points: TRIBE_NEWS_MAILS_PER_AUTHOR,
  duration: TRIBE_NEWS_WINDOW_SECONDS,
})
const tribeMails = new RateLimiterMemory({
  keyPrefix: 'tribe-news-tribe',
  points: TRIBE_NEWS_MAILS_PER_TRIBE,
  duration: TRIBE_NEWS_WINDOW_SECONDS,
})
const tribeSummaries = new RateLimiterMemory({
  keyPrefix: 'tribe-news-summary',
  points: 1,
  duration: TRIBE_NEWS_WINDOW_SECONDS,
})

/** Admins, the news bot and the system publish many companies on purpose, so each one is mailed. */
const isTrustedPublisher = (req: PayloadRequest): boolean =>
  !req.user || isAdminUser(req.user) || req.user.bot === true

/** Whether a new company gets a mail of its own. If not, `queueTribeSummary` covers it. */
export const claimTribeNewsMail = async (
  req: PayloadRequest,
  tribeID: string,
): Promise<boolean> => {
  if (isTrustedPublisher(req)) {
    return true
  }

  const author = await countUse(authorMails, String(req.user?.id))

  if (author.consumedPoints > TRIBE_NEWS_MAILS_PER_AUTHOR) {
    return false
  }

  const tribe = await countUse(tribeMails, tribeID)

  return tribe.consumedPoints <= TRIBE_NEWS_MAILS_PER_TRIBE
}

/** One mail per window for all companies without a mail of their own, sent when the window ends. */
export const queueTribeSummary = async (
  req: PayloadRequest,
  { id, name, recipients, unsubscribeURL }: TribeSummary,
): Promise<void> => {
  const { consumedPoints, msBeforeNext } = await countUse(tribeSummaries, id)

  if (consumedPoints > 1) {
    return
  }

  const subject = `More new companies in ${name}`
  await queueNotificationEmails({
    content: await buildNotificationEmail({
      details: [
        {
          label: 'See them all',
          value: buildFrontendDocumentURL({ collection: 'identities', id }),
        },
      ],
      footer: `Unsubscribe: ${unsubscribeURL}`,
      intro: `Several more companies were published under the tribe you follow: ${name}.`,
      title: subject,
    }),
    recipients,
    req,
    subject,
    waitUntil: new Date(Date.now() + msBeforeNext),
  })
}
