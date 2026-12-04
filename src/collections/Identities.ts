import { anyone } from '@/access/anyone'
import { completenessScoreField } from '@/fields/completenessScoreField'
import { createdByField } from '@/fields/createdByField'
import { markdownField } from '@/fields/markdownField'
import { notificationSubscriberCountField } from '@/fields/notificationSubscriberCountField'
import { notificationSubscriptionStatusField } from '@/fields/notificationSubscriptionStatusField'
import { serverURLField } from '@/fields/serverURLField'
import { computeContentRanking } from '@/hooks/computeContentRanking'
import { lazySendItemUpdateNotifications } from '@/hooks/lazyCollectionHooks'
import {
  populateLegacyIdentities,
  resolveLegacyIdentityByMongoID,
} from '@/hooks/resolveLegacyIdentity'
import { onlyOwnDocsOrAdmin } from '@/access/onlyOwnDocsOrAdmin'
import { adminOnly } from '@/access/admin'
import { TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'
import { ObjectId } from 'mongodb'
import type { CollectionBeforeValidateHook, CollectionConfig } from 'payload'

const populateIdentityID: CollectionBeforeValidateHook = (args) => {
  if (args.operation !== 'create') {
    return args.data
  }

  if (args.data?.id) {
    return args.data
  }

  return {
    ...args.data,
    id: new ObjectId().toHexString(),
  }
}

export const Identities: CollectionConfig = {
  slug: 'identities',
  labels: {
    singular: 'Tribe',
    plural: 'Tribes',
  },
  admin: {
    useAsTitle: 'name',
    group: 'Directory',
    defaultColumns: ['name', 'website', 'company'],
  },
  defaultSort: '-contentRankScore',
  access: {
    create: adminOnly,
    delete: onlyOwnDocsOrAdmin,
    read: anyone,
    update: onlyOwnDocsOrAdmin,
  },
  hooks: {
    beforeValidate: [populateIdentityID],
    beforeOperation: [resolveLegacyIdentityByMongoID],
    afterOperation: [populateLegacyIdentities],
    beforeChange: [
      computeContentRanking({
        fieldPaths: ['website', 'image', 'description'],
      }),
    ],
    afterChange: [lazySendItemUpdateNotifications('identities')],
  },
  fields: [
    createdByField,
    serverURLField(),
    {
      name: 'id',
      label: 'Tribe ID',
      type: 'text',
      maxLength: TEXT_INPUT_MAX_LENGTH,
      required: true,
      unique: true,
      index: true,
      admin: {
        description: 'Use this ID when sharing a tribe from another nSwap server.',
      },
    },
    { name: 'name', type: 'text', required: true, maxLength: TEXT_INPUT_MAX_LENGTH },
    { name: 'website', type: 'text', maxLength: TEXT_INPUT_MAX_LENGTH },
    {
      name: 'image',
      type: 'upload',
      relationTo: 'media',
    },
    markdownField({
      name: 'description',
      label: 'Description',
    }),
    {
      name: 'connectedTribes',
      label: 'Connected tribes',
      type: 'relationship',
      relationTo: 'identities',
      hasMany: true,
      index: true,
      filterOptions: ({ id }) => (id ? { id: { not_equals: id } } : true),
      admin: {
        description:
          "Content from these tribes also appears on this tribe's homepage, ranked a little below this tribe's own.",
      },
    },
    {
      name: 'itemCount',
      type: 'number',
      defaultValue: 0,
      index: true,
      admin: {
        hidden: true,
        readOnly: true,
      },
      access: {
        create: () => false,
        update: () => false,
      },
    },
    notificationSubscriberCountField(),
    notificationSubscriptionStatusField('identities'),
    completenessScoreField,
  ],
}
