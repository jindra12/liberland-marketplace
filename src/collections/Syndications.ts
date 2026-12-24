import { anyone } from '@/access/anyone'
import { adminOnly, isAdminUser } from '@/access/admin'
import { createdByField } from '@/fields/createdByField'
import { TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'
import { markdownField } from '@/fields/markdownField'
import { limitSyndicationRequests } from '@/hooks/limitSyndicationRequests'
import {
  ValidationError,
  type Access,
  type CollectionBeforeValidateHook,
  type CollectionConfig,
} from 'payload'

import type { Syndication } from '@/payload-types'

/** Longest description of a marketplace that is still waiting for review. */
const REQUEST_DESCRIPTION_MAX_LENGTH = 5000

const publishedOrAdmin: Access = ({ req: { user } }) => {
  if (isAdminUser(user)) {
    return true
  }

  return {
    _status: {
      equals: 'published',
    },
  }
}

const forceDraftOnCreate: CollectionBeforeValidateHook<Syndication> = ({
  data,
  operation,
  req,
}) => {
  if (operation !== 'create' || isAdminUser(req.user)) {
    return data
  }
  if ((data?.description?.length ?? 0) > REQUEST_DESCRIPTION_MAX_LENGTH) {
    throw new ValidationError({
      collection: 'syndications',
      errors: [
        {
          message: `Use at most ${REQUEST_DESCRIPTION_MAX_LENGTH} characters for the description.`,
          path: 'description',
        },
      ],
      req,
    })
  }

  return {
    ...data,
    _status: 'draft',
    autoEnable: false,
  }
}

export const Syndications: CollectionConfig = {
  slug: 'syndications',
  versions: {
    drafts: true,
  },
  admin: {
    useAsTitle: 'name',
    group: 'Directory',
    defaultColumns: ['name', 'url', '_status'],
  },
  access: {
    create: anyone,
    delete: adminOnly,
    read: publishedOrAdmin,
    update: adminOnly,
  },
  hooks: {
    beforeOperation: [limitSyndicationRequests],
    beforeValidate: [forceDraftOnCreate],
  },
  fields: [
    createdByField,
    {
      name: 'name',
      type: 'text',
      required: true,
      maxLength: TEXT_INPUT_MAX_LENGTH,
    },
    {
      name: 'url',
      type: 'text',
      required: true,
      maxLength: TEXT_INPUT_MAX_LENGTH,
      validate: (value?: null | string) => {
        if (!value?.trim()) {
          return 'URL is required.'
        }

        try {
          const parsed = new URL(value.trim())
          if (parsed.protocol !== 'https:') {
            return 'URL must use https.'
          }

          return true
        } catch {
          return 'Please enter a valid https URL.'
        }
      },
    },
    {
      name: 'autoEnable',
      type: 'checkbox',
      label: 'Auto enable?',
      defaultValue: false,
    },
    {
      name: 'nsfw',
      type: 'checkbox',
      label: 'NSFW',
      defaultValue: false,
    },
    markdownField({
      name: 'description',
      label: 'Description',
    }),
  ],
}
