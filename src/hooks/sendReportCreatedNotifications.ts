import type { CollectionAfterChangeHook } from 'payload'

import { createModerationNotifier } from '@/moderation/utils'

type ReportDoc = {
  contentLink: string
  id: string
  reason: string
  status?: string | null
}

const notifyAdministrators = createModerationNotifier({
  collection: 'reports',
  recordName: 'reports',
})

export const sendReportCreatedNotifications: CollectionAfterChangeHook<ReportDoc> = async ({
  doc,
  operation,
  req,
}) => {
  if (operation !== 'create') {
    return doc
  }

  await notifyAdministrators(req, {
    details: [
      {
        label: 'Content link',
        value: doc.contentLink,
      },
      {
        label: 'Reason',
        value: doc.reason,
      },
      {
        label: 'Status',
        value: doc.status || 'waiting',
      },
    ],
    intro: 'A new report has been created and is waiting for moderation.',
    subject: 'New report received',
    title: 'New report received',
  })

  return doc
}
