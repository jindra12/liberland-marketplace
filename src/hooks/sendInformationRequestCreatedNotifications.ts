import type { CollectionAfterChangeHook } from 'payload'

import { createModerationNotifier } from '@/moderation/utils'

type InformationRequestDoc = {
  id: string
  reason: string
  user: string | { id?: string | null } | null
}

const notifyAdministrators = createModerationNotifier({
  collection: 'information-requests',
  recordName: 'information requests',
})

export const sendInformationRequestCreatedNotifications: CollectionAfterChangeHook<
  InformationRequestDoc
> = async ({ doc, operation, req }) => {
  if (operation !== 'create') {
    return doc
  }

  await notifyAdministrators(req, {
    details: [
      {
        label: 'User',
        value: typeof doc.user === 'string' ? doc.user : doc.user?.id || 'unknown',
      },
      {
        label: 'Reason',
        value: doc.reason,
      },
    ],
    intro: 'A new GDPR information request has been created.',
    subject: 'New information request received',
    title: 'New information request',
  })

  return doc
}
