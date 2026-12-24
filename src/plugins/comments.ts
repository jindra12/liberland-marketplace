import commentsPluginImport from 'payload-plugin-comments'
import type { CollectionConfig, Config, Field, Plugin } from 'payload'

import { anyone } from '@/access/anyone'
import { authenticated } from '@/access/authenticated'
import { TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'
import { markdownField } from '@/fields/markdownField'
import { requireOwnCompany } from '@/hooks/requireOwnCompany'
import { requireVerifiedEmailToCreate } from '@/hooks/requireVerifiedEmail'
import { canDeleteCompanyContent } from '@/access/canDeleteCompanyContent'
import { onlyOwnDocsOrAdmin } from '@/access/onlyOwnDocsOrAdmin'
import { onlyOwnDocsOrAdminFilter } from '@/access/onlyOwnDocsOrAdmin'
import { computeContentRanking } from '@/hooks/computeContentRanking'
import { keepStoredCounter } from '@/hooks/keepStoredCounter'
import { setCommentServerUrl } from '@/hooks/setCommentServerUrl'
import { syncCommentTarget } from '@/hooks/syncCommentTarget'
import {
  rememberReplyParentBeforeDelete,
  updateCommentReplyCountAfterChange,
  updateCommentReplyCountAfterDelete,
} from '@/hooks/updateCommentReplyCount'

type CommentsPluginFactory = (options?: Record<string, unknown>) => Plugin

const commentsPlugin = (
  typeof commentsPluginImport === 'function'
    ? commentsPluginImport
    : (commentsPluginImport as unknown as { default: CommentsPluginFactory }).default
) as CommentsPluginFactory

const commentTargets = ['jobs', 'companies', 'posts', 'products', 'identities', 'startups'] as const

const baseComments = commentsPlugin({
  slug: 'comments',
  fields: [
    { ...markdownField({ name: 'content', label: 'Content' }), required: true },
    {
      name: 'company',
      type: 'relationship',
      relationTo: 'companies',
      index: true,
      required: true,
      filterOptions: onlyOwnDocsOrAdminFilter,
    },
    { name: 'replyPost', type: 'relationship', relationTo: [...commentTargets], required: true },
    { name: 'replyComment', type: 'relationship', relationTo: 'comments', index: true },
    {
      name: 'replyCount',
      type: 'number',
      defaultValue: 0,
      access: {
        create: () => false,
        update: () => false,
      },
      admin: {
        readOnly: true,
      },
      hooks: {
        beforeChange: [keepStoredCounter],
      },
    },
    {
      name: 'serverUrl',
      type: 'text',
      maxLength: TEXT_INPUT_MAX_LENGTH,
      admin: { hidden: true, readOnly: true },
    },
    {
      name: 'replyPostRelationTo',
      type: 'text',
      maxLength: TEXT_INPUT_MAX_LENGTH,
      index: true,
      admin: { hidden: true, readOnly: true },
    },
    {
      name: 'replyPostValue',
      type: 'text',
      maxLength: TEXT_INPUT_MAX_LENGTH,
      index: true,
      admin: { hidden: true, readOnly: true },
    },
  ],
  collectionsAllowingComments: [...commentTargets],
  autoPublish: true,
  hasPublishedCommentFields: [],
})

export const comments: Plugin = (config: Config): Config => {
  const withComments = baseComments(config) as Config

  return {
    ...withComments,
    collections: (withComments.collections ?? []).map((collection: CollectionConfig) => {
      if (collection.slug !== 'comments') return collection

      return {
        ...collection,
        defaultSort: '-contentRankScore',
        // This legacy plugin's Express handlers are not Payload endpoints; use native CRUD.
        endpoints: (collection.endpoints || []).filter(
          (endpoint) =>
            endpoint.path !== '/add-comment' && endpoint.path !== '/has-published-comment',
        ),
        access: {
          ...collection.access,
          create: authenticated,
          read: anyone,
          update: onlyOwnDocsOrAdmin,
          delete: canDeleteCompanyContent,
        },
        fields: (collection.fields ?? []).filter(
          (field: Field) =>
            !(
              typeof field === 'object' &&
              field !== null &&
              'name' in field &&
              field.name === 'isApproved'
            ),
        ),
        hooks: {
          ...collection.hooks,
          beforeChange: [
            setCommentServerUrl,
            syncCommentTarget,
            requireOwnCompany,
            requireVerifiedEmailToCreate,
            computeContentRanking({
              fieldPaths: ['content', 'replyPost', 'replyComment'],
              includeSubscriberCount: false,
            }),
            ...(collection.hooks?.beforeChange ?? []),
          ],
          afterChange: [
            updateCommentReplyCountAfterChange,
            ...(collection.hooks?.afterChange ?? []),
          ],
          beforeDelete: [
            rememberReplyParentBeforeDelete,
            ...(collection.hooks?.beforeDelete ?? []),
          ],
          afterDelete: [
            updateCommentReplyCountAfterDelete,
            ...(collection.hooks?.afterDelete ?? []),
          ],
        },
      }
    }),
  }
}
