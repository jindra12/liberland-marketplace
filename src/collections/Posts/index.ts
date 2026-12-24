import type { CollectionConfig } from 'payload'

import { authenticated } from '../../access/authenticated'
import { authenticatedOrPublished } from '../../access/authenticatedOrPublished'
import { canDeleteCompanyContent } from '@/access/canDeleteCompanyContent'
import { onlyOwnDocsOrAdmin, onlyOwnDocsOrAdminFilter } from '@/access/onlyOwnDocsOrAdmin'
import { completenessScoreField } from '@/fields/completenessScoreField'
import { createdByField } from '@/fields/createdByField'
import { serverURLField } from '@/fields/serverURLField'
import { TEXT_INPUT_MAX_LENGTH, URL_INPUT_MAX_LENGTH } from '@/fields/constants'
import { computeContentRanking } from '@/hooks/computeContentRanking'
import { generatePreviewPath } from '../../utilities/generatePreviewPath'
import { markdownField } from '@/fields/markdownField'
import { populateAuthors } from './hooks/populateAuthors'
import { setPostAuthors } from './hooks/setPostAuthors'
import { setAiPublicationKey } from './hooks/setAiPublicationKey'
import { computeHotScore } from './hooks/computeHotScore'
import { syncPostHotScoreAfterPostChange } from '@/ranking/hooks'
import { revalidateDelete, revalidatePost } from './hooks/revalidatePost'
import { requireOwnCompany } from '@/hooks/requireOwnCompany'
import { requireVerifiedEmailToPublish } from '@/hooks/requireVerifiedEmailToPublish'

import {
  MetaDescriptionField,
  MetaImageField,
  MetaTitleField,
  OverviewField,
  PreviewField,
} from '@payloadcms/plugin-seo/fields'
import { slugField } from 'payload'
import {
  RELATED_POSTS_COMPLEXITY,
  RELATED_POSTS_MAX,
  RELATED_POSTS_MAX_DEPTH,
} from './constants'

export const Posts: CollectionConfig<'posts'> = {
  slug: 'posts',
  defaultSort: '-contentRankScore',
  access: {
    create: authenticated,
    delete: canDeleteCompanyContent,
    read: authenticatedOrPublished,
    update: onlyOwnDocsOrAdmin,
  },
  // This config controls what's populated by default when a post is referenced
  // https://payloadcms.com/docs/queries/select#defaultpopulate-collection-config-property
  // Type safe if the collection slug generic is passed to `CollectionConfig` - `CollectionConfig<'posts'>
  defaultPopulate: {
    title: true,
    serverURL: true,
    slug: true,
    categories: true,
    meta: {
      image: true,
      description: true,
    },
  },
  admin: {
    hidden: true,
    group: false,
    defaultColumns: ['title', 'slug', 'updatedAt'],
    livePreview: {
      url: ({ data, req }) =>
        generatePreviewPath({
          slug: data?.slug,
          collection: 'posts',
          req,
        }),
    },
    preview: (data, { req }) =>
      generatePreviewPath({
        slug: data?.slug as string,
        collection: 'posts',
        req,
      }),
    useAsTitle: 'title',
    baseFilter: ({ req }) => {
      const filter = onlyOwnDocsOrAdminFilter({ user: req.user })
      return typeof filter === 'object' ? filter : null
    },
  },
  fields: [
    createdByField,
    serverURLField(),
    {
      name: 'aiPublicationKey',
      type: 'text',
      unique: true,
      hidden: true,
      access: { create: () => false, update: () => false },
    },
    {
      name: 'title',
      type: 'text',
      required: true,
      maxLength: TEXT_INPUT_MAX_LENGTH,
    },
    {
      name: 'repost',
      type: 'text',
      maxLength: URL_INPUT_MAX_LENGTH,
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'company',
      type: 'relationship',
      relationTo: 'companies',
      required: true,
      filterOptions: ({ user }) => {
        if (user?.bot === true) {
          return {
            noAutoPost: {
              not_equals: true,
            },
          }
        }

        return onlyOwnDocsOrAdminFilter({ user })
      },
      admin: {
        position: 'sidebar',
      },
    },
    {
      type: 'tabs',
      tabs: [
        {
          fields: [
            {
              name: 'heroImage',
              type: 'upload',
              relationTo: 'media',
            },
            markdownField({
              name: 'content',
              label: 'Content',
              required: true,
            }),
          ],
          label: 'Content',
        },
        {
          fields: [
            {
              name: 'relatedPosts',
              type: 'relationship',
              admin: {
                position: 'sidebar',
              },
              filterOptions: ({ id, relationTo }) => {
                if (relationTo !== 'posts') {
                  return true
                }
                return {
                  id: {
                    not_in: [id],
                  },
                }
              },
              hasMany: true,
              maxRows: RELATED_POSTS_MAX,
              maxDepth: RELATED_POSTS_MAX_DEPTH,
              graphQL: { complexity: RELATED_POSTS_COMPLEXITY },
              relationTo: ['companies', 'jobs', 'posts', 'products', 'identities', 'startups'],
            },
            {
              name: 'categories',
              type: 'relationship',
              admin: {
                position: 'sidebar',
              },
              hasMany: true,
              relationTo: 'categories',
            },
          ],
          label: 'Meta',
        },
        {
          name: 'meta',
          label: 'SEO',
          fields: [
            OverviewField({
              titlePath: 'meta.title',
              descriptionPath: 'meta.description',
              imagePath: 'meta.image',
            }),
            MetaTitleField({
              hasGenerateFn: true,
            }),
            MetaImageField({
              relationTo: 'media',
            }),

            MetaDescriptionField({}),
            PreviewField({
              // if the `generateUrl` function is configured
              hasGenerateFn: true,

              // field paths to match the target field for data
              titlePath: 'meta.title',
              descriptionPath: 'meta.description',
            }),
          ],
        },
      ],
    },
    {
      name: 'publishedAt',
      type: 'date',
      admin: {
        date: {
          pickerAppearance: 'dayAndTime',
        },
        position: 'sidebar',
      },
      hooks: {
        beforeChange: [
          ({ siblingData, value }) => {
            if (siblingData._status === 'published' && !value) {
              return new Date()
            }
            return value
          },
        ],
      },
    },
    {
      name: 'authors',
      type: 'relationship',
      admin: {
        position: 'sidebar',
      },
      hasMany: true,
      relationTo: 'users',
    },
    completenessScoreField,
    {
      name: 'hotScore',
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
    // This field is only used to populate the user data via the `populateAuthors` hook
    // This is because the `user` collection has access control locked to protect user privacy
    // GraphQL will also not return mutated user data that differs from the underlying schema
    {
      name: 'populatedAuthors',
      type: 'array',
      access: {
        update: () => false,
      },
      admin: {
        disabled: true,
        readOnly: true,
      },
      fields: [
        {
          name: 'id',
          type: 'text',
          maxLength: TEXT_INPUT_MAX_LENGTH,
        },
        {
          name: 'name',
          type: 'text',
          maxLength: TEXT_INPUT_MAX_LENGTH,
        },
      ],
    },
    slugField(),
  ],
  hooks: {
    beforeChange: [
      setPostAuthors,
      setAiPublicationKey,
      requireOwnCompany,
      requireVerifiedEmailToPublish,
      computeContentRanking({
        fieldPaths: [
          'title',
          'heroImage',
          'content',
          'relatedPosts',
          'categories',
          'meta.title',
          'meta.description',
          'meta.image',
        ],
      }),
      computeHotScore,
    ],
    afterChange: [syncPostHotScoreAfterPostChange, revalidatePost],
    afterRead: [populateAuthors],
    afterDelete: [revalidateDelete],
  },
  versions: {
    drafts: {
      autosave: {
        interval: 100, // We set this interval for optimal live preview
      },
      schedulePublish: true,
    },
    maxPerDoc: 50,
  },
}
