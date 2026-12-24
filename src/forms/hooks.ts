import type { BeforeEmail } from '@payloadcms/plugin-form-builder/types'
import type { CollectionBeforeOperationHook } from 'payload'
import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible'

import type { FormSubmission } from '@/payload-types'
import { createActionQuota } from '@/security/quota/utils'
import { toStringID } from '@/utilities/toStringID'
import { FORM_EMAILS_PER_RECIPIENT_PER_DAY, FORM_SUBMISSIONS_PER_HOUR } from './constants'

const consumeSubmission = createActionQuota({
  action: 'form-submission',
  points: FORM_SUBMISSIONS_PER_HOUR,
  durationSeconds: 60 * 60,
})

const recipients = new RateLimiterMemory({
  keyPrefix: 'form-email-recipient',
  points: FORM_EMAILS_PER_RECIPIENT_PER_DAY,
  duration: 24 * 60 * 60,
})

export const limitFormSubmissions: CollectionBeforeOperationHook = async ({
  operation,
  overrideAccess,
  req,
}) => {
  if (operation === 'create' && !overrideAccess) {
    await consumeSubmission(req)
  }
}

const consumeRecipient = async (address: string): Promise<boolean> => {
  // One submission writes to one address, not to a list.
  if (/[,;]/.test(address)) {
    return false
  }
  try {
    await recipients.consume(address.trim().toLowerCase())
    return true
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      return false
    }
    throw error
  }
}

/** Sends few mails to an address that a visitor typed in. The submission itself is always kept. */
export const limitFormEmails: BeforeEmail<FormSubmission> = async (emails, { data, req }) => {
  const id = toStringID(data.form)
  if (!id) {
    return []
  }
  const form = await req.payload.findByID({ collection: 'forms', id, depth: 0, req })
  const allowed = await Promise.all(
    emails.map(async (email, index) => {
      const template = form.emails?.[index]
      const typedIn = [
        template?.emailTo?.includes('{{') && email.to,
        template?.cc?.includes('{{') && email.cc,
        template?.bcc?.includes('{{') && email.bcc,
      ].filter((address): address is string => Boolean(address))

      return (await Promise.all(typedIn.map(consumeRecipient))).every(Boolean)
    }),
  )

  return emails.filter((_, index) => allowed[index])
}
