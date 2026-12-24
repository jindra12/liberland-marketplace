import type { PayloadRequest } from 'payload'
import { RateLimiterMemory } from 'rate-limiter-flexible'

import { getAdminNotificationEmails } from '@/hooks/adminNotificationEmails'
import {
  buildNotificationEmail,
  queueNotificationEmails,
  sendNotificationEmails,
} from '@/hooks/notificationEmails'
import { countUse } from '@/security/quota/count'
import { getServerSideURL } from '@/utilities/getURL'
import { MODERATION_MAIL_WINDOW_SECONDS, MODERATION_MAILS_PER_WINDOW } from './constants'
import type { ModerationNotice, ModerationNoticeKind } from './types'

/** Sent when the window ends, so it covers every record that arrived without a mail of its own. */
const queueFollowUp = async (
  { collection, recordName }: ModerationNoticeKind,
  recipients: string[],
  msUntilWindowEnds: number,
  req: PayloadRequest,
): Promise<void> => {
  const now = Date.now()
  const windowEnd = new Date(now + msUntilWindowEnds)
  const subject = `More ${recordName} received`
  const content = await buildNotificationEmail({
    details: [
      { label: 'From', value: new Date(now).toISOString() },
      { label: 'Until', value: windowEnd.toISOString() },
      { label: 'Full list', value: `${getServerSideURL()}/admin/collections/${collection}` },
    ],
    intro: `More than ${MODERATION_MAILS_PER_WINDOW} ${recordName} arrived within an hour, so the later ones were not mailed one by one. All of them are in the admin list.`,
    title: subject,
  })

  await queueNotificationEmails({ content, recipients, req, subject, waitUntil: windowEnd })
}

/**
 * Tell administrators about each new record. Past the hourly limit the records are still stored, and
 * one follow-up mail announces them together.
 */
export const createModerationNotifier = (kind: ModerationNoticeKind) => {
  const limiter = new RateLimiterMemory({
    keyPrefix: `moderation-mail:${kind.collection}`,
    points: MODERATION_MAILS_PER_WINDOW,
    duration: MODERATION_MAIL_WINDOW_SECONDS,
  })

  return async (req: PayloadRequest, notice: ModerationNotice): Promise<void> => {
    const recipients = await getAdminNotificationEmails({ req })

    if (recipients.length === 0) {
      return
    }

    const { consumedPoints, msBeforeNext } = await countUse(limiter, kind.collection)

    if (consumedPoints > MODERATION_MAILS_PER_WINDOW) {
      if (consumedPoints === MODERATION_MAILS_PER_WINDOW + 1) {
        await queueFollowUp(kind, recipients, msBeforeNext, req)
      }
      return
    }

    await sendNotificationEmails({
      content: await buildNotificationEmail({
        details: notice.details,
        intro: notice.intro,
        title: notice.title,
      }),
      recipients,
      req,
      subject: notice.subject,
    })
  }
}
