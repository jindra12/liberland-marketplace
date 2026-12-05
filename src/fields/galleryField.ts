import type { Field } from 'payload'
import { GALLERY_MAX_ROWS } from './constants'

export const galleryField = (): Field => ({
  name: 'gallery',
  label: 'Gallery',
  type: 'upload',
  relationTo: 'media',
  hasMany: true,
  maxRows: GALLERY_MAX_ROWS,
  admin: {
    description: `Additional images shown after the main image, in this order (up to ${GALLERY_MAX_ROWS}).`,
    isSortable: true,
  },
})
