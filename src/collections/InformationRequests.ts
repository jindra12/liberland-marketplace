import type {
  ClientUser,
  CollectionBeforeChangeHook,
  CollectionBeforeValidateHook,
  CollectionConfig,
} from 'payload'

import { adminOnly, isAdminUser } from '@/access/admin'
import { createdByField } from '@/fields/createdByField'
import { TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'
import { lazySendInformationRequestCreatedNotifications } from '@/hooks/lazyCollectionHooks'
import { INFORMATION_REQUEST_QUOTA } from '@/moderation/constants'
import { createActionQuota } from '@/security/quota/utils'

const consumeInformationRequest = createActionQuota(INFORMATION_REQUEST_QUOTA)

const ownOrAdmin = ({ req: { user } }: { req: { user?: ClientUser | null } }) => {
  if (isAdminUser(user)) {
    return true
  }

  if (!user) {
    return false
  }

  return {
    user: {
      equals: user.id,
    },
  }
}

const attachUser: CollectionBeforeValidateHook = ({ data, operation, req }) => {
  if (operation !== 'create' || !req.user) {
    return data
  }

  return {
    ...data,
    user: req.user.id,
  }
}

const limitInformationRequests: CollectionBeforeChangeHook = async ({ data, operation, req }) => {
  if (operation === 'create') {
    await consumeInformationRequest(req)
  }

  return data
}

export const InformationRequests: CollectionConfig = {
  slug: 'information-requests',
  admin: {
    group: 'Moderation',
    hidden: ({ user }) => !isAdminUser(user),
    defaultColumns: ['user', 'reason', 'updatedAt'],
    useAsTitle: 'reason',
  },
  access: {
    create: ({ req: { user } }) => Boolean(user),
    delete: adminOnly,
    read: ownOrAdmin,
    update: adminOnly,
  },
  hooks: {
    afterChange: [lazySendInformationRequestCreatedNotifications],
    beforeChange: [limitInformationRequests],
    beforeValidate: [attachUser],
  },
  fields: [
    createdByField,
    {
      name: 'user',
      type: 'relationship',
      relationTo: 'users',
      required: true,
      maxDepth: 0,
      admin: {
        hidden: true,
        readOnly: true,
      },
    },
    {
      name: 'reason',
      type: 'text',
      required: true,
      maxLength: TEXT_INPUT_MAX_LENGTH,
    },
  ],
  timestamps: true,
}
