import { computeContentRanking } from '@/hooks/computeContentRanking'
import { createdByField } from '@/fields/createdByField'
import { completenessScoreField } from '@/fields/completenessScoreField'
import { markdownField } from '@/fields/markdownField'
import { notificationSubscriberCountField } from '@/fields/notificationSubscriberCountField'
import { notificationSubscriptionStatusField } from '@/fields/notificationSubscriptionStatusField'
import { serverURLField } from '@/fields/serverURLField'
import { cryptoAddressesField } from '@/fields/cryptoAddressesField'
import { galleryField } from '@/fields/galleryField'
import { publishedOrOwnDocsOrAdmin } from '@/access/publishedOrOwnDocsOrAdmin'
import { canCreateContentWithPublicCompany } from '@/access/publicCompanyAccess'
import { keepCompanyPrivate } from '@/hooks/keepCompanyPrivate'
import { requireVerifiedEmailToPublish } from '@/hooks/requireVerifiedEmailToPublish'
import { TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'
import { syncCompanyChildrenIdentity } from '@/hooks/syncCompanyIdentityId'
import {
  lazySendItemUpdateNotifications,
  lazySendRelatedItemPublishedNotifications,
  lazyUpdateIdentityItemCountAfterChange,
  lazyUpdateIdentityItemCountAfterDelete,
} from '@/hooks/lazyCollectionHooks'
import { onlyOwnDocsOrAdmin, onlyOwnDocsOrAdminFilter } from '@/access/onlyOwnDocsOrAdmin'
import type { CollectionConfig } from 'payload'
import { preserveLegacyPaymentSecret, paymentWebhookFields } from '@/payments/fields'

export const Companies: CollectionConfig = {
  slug: 'companies',
  defaultSort: '-contentRankScore',
  hooks: {
    beforeValidate: [
      ({ data, operation }) => {
        if (operation !== 'create') {
          return data
        }

        return {
          ...data,
          isPrivate: data?.isPrivate === true,
        }
      },
    ],
    beforeChange: [
      keepCompanyPrivate,
      preserveLegacyPaymentSecret,
      computeContentRanking({
        fieldPaths: ['website', 'phone', 'email', 'image', 'description'],
      }),
      requireVerifiedEmailToPublish,
    ],
    afterChange: [
      syncCompanyChildrenIdentity,
      lazySendItemUpdateNotifications('companies'),
      lazySendRelatedItemPublishedNotifications({
        childCollection: 'companies',
        getParentID: (doc) =>
          typeof doc.identity === 'string' ? doc.identity : (doc.identity?.id ?? null),
        parentCollection: 'identities',
      }),
      lazyUpdateIdentityItemCountAfterChange('identity'),
    ],
    afterDelete: [lazyUpdateIdentityItemCountAfterDelete('identity')],
  },
  versions: {
    drafts: true,
  },
  admin: {
    useAsTitle: 'name',
    group: 'Directory',
    defaultColumns: ['name', 'website', 'phone', 'email', '_status'],
    components: {
      edit: {
        PublishButton: '@/components/VerifiedPublishButton',
      },
    },
    baseFilter: ({ req }) => {
      const filter = onlyOwnDocsOrAdminFilter({ user: req.user })
      return typeof filter === 'object' ? filter : null
    },
  },
  access: {
    create: canCreateContentWithPublicCompany,
    delete: onlyOwnDocsOrAdmin,
    read: publishedOrOwnDocsOrAdmin,
    update: onlyOwnDocsOrAdmin,
  },
  fields: [
    createdByField,
    {
      name: 'ownershipTransfer',
      type: 'json',
      admin: { hidden: true },
      access: { create: () => false, read: () => false, update: () => false },
      disableDuplicate: true,
    },
    serverURLField(),
    {
      name: 'isPrivate',
      type: 'checkbox',
      defaultValue: false,
      index: true,
      admin: {
        description:
          'Keep this enabled to restrict the company from being used in jobs, products, and ventures.',
      },
    },
    {
      name: 'noAutoPost',
      type: 'checkbox',
      defaultValue: false,
      label: 'Disable automated posting?',
    },
    {
      name: 'verification',
      type: 'select',
      defaultValue: 'unverified',
      label: 'Verification',
      options: [
        {
          label: 'Trader',
          value: 'trader',
        },
        {
          label: 'Private seller',
          value: 'private-seller',
        },
        {
          label: 'Unverified / not provided',
          value: 'unverified',
        },
      ],
    },
    { name: 'name', type: 'text', required: true, maxLength: TEXT_INPUT_MAX_LENGTH },
    { name: 'website', type: 'text', maxLength: TEXT_INPUT_MAX_LENGTH },
    { name: 'phone', type: 'text', maxLength: TEXT_INPUT_MAX_LENGTH },
    { name: 'email', type: 'email' },
    cryptoAddressesField(),
    ...paymentWebhookFields,
    {
      name: 'image',
      type: 'upload',
      relationTo: 'media',
    },
    galleryField(),
    markdownField({
      name: 'description',
      label: 'Description',
    }),
    {
      name: 'identity',
      label: 'Tribe',
      type: 'relationship',
      relationTo: 'identities',
      required: true,
      admin: {
        allowCreate: true,
        allowEdit: true,
      },
    },
    {
      name: 'allowedIdentities',
      label: 'Allowed tribes',
      type: 'relationship',
      relationTo: 'identities',
      hasMany: true,
      index: true,
      admin: {
        allowCreate: true,
        allowEdit: true,
      },
    },
    {
      name: 'disallowedIdentities',
      label: 'Disallowed tribes',
      type: 'relationship',
      relationTo: 'identities',
      hasMany: true,
      index: true,
      admin: {
        allowCreate: true,
        allowEdit: true,
      },
    },
    notificationSubscriberCountField(),
    notificationSubscriptionStatusField('companies'),
    completenessScoreField,
  ],
}
