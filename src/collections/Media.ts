import type { CollectionConfig, FieldAccess } from 'payload'

import {
  FixedToolbarFeature,
  InlineToolbarFeature,
  lexicalEditor,
} from '@payloadcms/richtext-lexical'
import path from 'path'
import { fileURLToPath } from 'url'

import { anyone } from '../access/anyone'
import { isAdminUser } from '@/access/admin'
import { authenticated } from '../access/authenticated'
import { createdByField } from '@/fields/createdByField'
import { TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'
import { onlyOwnDocsOrAdmin } from '@/access/onlyOwnDocsOrAdmin'
import { limitMediaUploads } from '@/hooks/limitMediaUploads'
import { limitMediaListing } from '@/hooks/limitMediaListing'
import { prepareMediaFile } from '@/hooks/prepareMediaFile'
import { toStringID } from '@/utilities/toStringID'
import { MEDIA_MIME_TYPES } from '@/media/constants'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

/** Without a document, Payload asks whether the caller may filter by uploader; lists hold only their own uploads. */
const uploaderOrAdmin: FieldAccess = ({ doc, req: { user } }) =>
  isAdminUser(user) || Boolean(user && (!doc || toStringID(doc.createdBy) === String(user.id)))

export const Media: CollectionConfig = {
  slug: 'media',
  folders: true,
  access: {
    create: authenticated,
    delete: onlyOwnDocsOrAdmin,
    read: anyone,
    update: onlyOwnDocsOrAdmin,
    admin: ({ req }) => isAdminUser(req.user),
  },
  hooks: {
    beforeOperation: [limitMediaUploads, limitMediaListing, prepareMediaFile],
  },
  fields: [
    { ...createdByField, access: { read: uploaderOrAdmin } },
    {
      name: 'alt',
      type: 'text',
      maxLength: TEXT_INPUT_MAX_LENGTH,
      //required: true,
    },
    {
      name: 'caption',
      type: 'richText',
      editor: lexicalEditor({
        features: ({ rootFeatures }) => {
          return [...rootFeatures, FixedToolbarFeature(), InlineToolbarFeature()]
        },
      }),
    },
  ],
  upload: {
    // Upload to the public/media directory in Next.js making them publicly accessible even outside of Payload
    staticDir: path.resolve(dirname, '../../public/media'),
    mimeTypes: MEDIA_MIME_TYPES,
    adminThumbnail: 'thumbnail',
    focalPoint: true,
    // Media is publicly readable and Payload serves files without Cache-Control, so browsers and the
    // frontend's image optimizer refetch every file on every view. A day keeps a re-cropped image
    // (same filename) from going stale for long.
    modifyResponseHeaders: ({ headers }) => {
      if (headers.has('Content-Type')) {
        headers.set('Cache-Control', 'public, max-age=86400')
      }

      return headers
    },
    imageSizes: [
      {
        name: 'thumbnail',
        width: 300,
      },
      {
        name: 'square',
        width: 500,
        height: 500,
      },
      {
        name: 'small',
        width: 600,
      },
      {
        name: 'medium',
        width: 900,
      },
      {
        name: 'large',
        width: 1400,
      },
      {
        name: 'xlarge',
        width: 1920,
      },
      {
        name: 'og',
        width: 1200,
        height: 630,
        crop: 'center',
      },
    ],
  },
}
