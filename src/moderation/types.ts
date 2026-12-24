import type { NotificationEmailDetail } from '@/emails/NotificationEmail'

export type ModerationNotice = {
  details: NotificationEmailDetail[]
  intro: string
  subject: string
  title: string
}

export type ModerationNoticeKind = {
  /** Collection that holds every record, also the ones that are not mailed one by one. */
  collection: 'information-requests' | 'reports'
  /** Plural name used in the follow-up mail, such as "reports". */
  recordName: string
}
