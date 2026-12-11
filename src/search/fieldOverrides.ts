import { Field } from 'payload'
import { TEXTAREA_MAX_LENGTH, TEXT_INPUT_MAX_LENGTH } from '@/fields/constants'
import { SEARCH_KEYWORDS_MAX_LENGTH } from './constants'

export const searchFields: Field[] = [
  {
    name: 'slug',
    type: 'text',
    maxLength: TEXT_INPUT_MAX_LENGTH,
    index: true,
    admin: {
      readOnly: true,
    },
  },
  {
    name: 'meta',
    label: 'Meta',
    type: 'group',
    index: true,
    admin: {
      readOnly: true,
    },
    fields: [
      {
        type: 'text',
        name: 'title',
        label: 'Title',
        maxLength: TEXT_INPUT_MAX_LENGTH,
      },
      {
        type: 'text',
        name: 'description',
        label: 'Description',
        maxLength: TEXTAREA_MAX_LENGTH,
      },
      {
        name: 'image',
        label: 'Image',
        type: 'upload',
        relationTo: 'media',
      },
    ],
  },
  {
    // Copied from rents and events, so expired ones drop out of search the moment they end; empty never expires.
    name: 'expiresAt',
    type: 'date',
    index: true,
    admin: {
      readOnly: true,
    },
  },
  {
    // Stems of the title, description and categories, for word-by-word search; built on sync and reindex.
    name: 'keywords',
    type: 'textarea',
    maxLength: SEARCH_KEYWORDS_MAX_LENGTH,
    admin: {
      readOnly: true,
      hidden: true,
    },
  },
  {
    label: 'Categories',
    name: 'categories',
    type: 'array',
    admin: {
      readOnly: true,
    },
    fields: [
      {
        name: 'relationTo',
        type: 'text',
        maxLength: TEXT_INPUT_MAX_LENGTH,
      },
      {
        name: 'categoryID',
        type: 'text',
        maxLength: TEXT_INPUT_MAX_LENGTH,
      },
      {
        name: 'title',
        type: 'text',
        maxLength: TEXT_INPUT_MAX_LENGTH,
      },
    ],
  },
]
