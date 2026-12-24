import type { Field, TextFieldSingleValidation } from 'payload'
import { text } from 'payload/shared'

const isRedirectTarget = (value: string): boolean =>
  /^\/(?![/\\])/.test(value) ||
  (URL.canParse(value) && ['http:', 'https:'].includes(new URL(value).protocol))

export const validateRedirectURL: TextFieldSingleValidation = (value, options) =>
  value && !isRedirectTarget(value)
    ? 'Enter a path that starts with / or an http(s) address.'
    : text(value, options)

/** Applies this site's rules to the plugin's custom redirect address. */
export const limitRedirectURL = (field: Field): Field =>
  field.type === 'text' && field.name === 'url' && !field.hasMany
    ? { ...field, validate: validateRedirectURL }
    : field
