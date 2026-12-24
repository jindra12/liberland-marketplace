import type { CollectionConfig } from 'payload'

import { createdByField } from '@/fields/createdByField'
import { TEXTAREA_MAX_LENGTH, URL_INPUT_MAX_LENGTH } from '@/fields/constants'
import { lazySendReportCreatedNotifications } from '@/hooks/lazyCollectionHooks'
import { adminOnly, adminOnlyFieldAccess, isAdminUser } from '@/access/admin'
import { REPORT_QUOTA } from '@/moderation/constants'
import { createActionQuota } from '@/security/quota/utils'

const limitReports = createActionQuota(REPORT_QUOTA)

export const Reports: CollectionConfig = {
  slug: 'reports',
  admin: {
    group: 'Moderation',
    hidden: ({ user }) => !isAdminUser(user),
    defaultColumns: ['userId', 'contentLink', 'reason', 'status', 'updatedAt'],
    useAsTitle: 'contentLink',
  },
  access: {
    admin: ({ req }) => isAdminUser(req.user),
    create: ({ req }) => isAdminUser(req.user) || Boolean(req.user?.emailVerified),
    delete: adminOnly,
    read: adminOnly,
    update: adminOnly,
  },
  hooks: {
    beforeChange: [
      async ({ data, operation, req }) => {
        if (operation !== 'create' || isAdminUser(req.user)) {
          return data
        }
        await limitReports(req)
        return { ...data, userId: req.user?.id, status: 'waiting' }
      },
    ],
    afterChange: [lazySendReportCreatedNotifications],
  },
  indexes: [
    {
      fields: ['userId', 'contentLink'],
      unique: true,
    },
    {
      fields: ['userId'],
    },
    {
      fields: ['contentLink'],
    },
  ],
  fields: [
    createdByField,
    {
      name: 'status',
      type: 'select',
      defaultValue: 'waiting',
      label: 'Status',
      options: [
        {
          label: 'Waiting',
          value: 'waiting',
        },
        {
          label: 'Resolved',
          value: 'resolved',
        },
        {
          label: 'Ignored',
          value: 'ignored',
        },
      ],
      access: {
        update: adminOnlyFieldAccess,
      },
    },
    {
      name: 'userId',
      type: 'relationship',
      relationTo: 'users',
      required: true,
      maxDepth: 0,
    },
    {
      name: 'contentLink',
      type: 'text',
      required: true,
      maxLength: URL_INPUT_MAX_LENGTH,
    },
    {
      name: 'reason',
      type: 'textarea',
      required: true,
      maxLength: TEXTAREA_MAX_LENGTH,
    },
  ],
  timestamps: true,
}
