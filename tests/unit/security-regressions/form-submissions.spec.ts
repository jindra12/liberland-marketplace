import type { BeforeEmail, FormattedEmail } from '@payloadcms/plugin-form-builder/types'
import type { CollectionBeforeOperationHook } from 'payload'
import { describe, expect, it } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'

import { contactForm } from '@/endpoints/seed/contact-form'
import { limitFormEmails, limitFormSubmissions } from '@/forms/hooks'
import type { Form, FormSubmission } from '@/payload-types'

type OperationArgs = Parameters<CollectionBeforeOperationHook>[0]
type EmailArgs = Parameters<BeforeEmail<FormSubmission>>[1]

const submit = async (address: string) =>
  limitFormSubmissions(
    Object.assign(mock<Extract<OperationArgs, { operation: 'create' }>>(), {
      operation: 'create' as const,
      overrideAccess: false,
      req: Object.assign(mock<OperationArgs['req']>(), {
        headers: new Headers({ 'x-real-ip': address }),
        user: null,
      }),
    }),
  )

const createEmail = (to: string): FormattedEmail => ({
  from: 'site@example.test',
  html: '<div>Received</div>',
  replyTo: 'site@example.test',
  subject: 'Received',
  to,
})

const send = async (emailTo: string, to: string) => {
  const req = mockDeep<EmailArgs['req']>()
  req.payload.findByID.mockResolvedValue(
    Object.assign(mock<Form>(), { emails: [{ emailTo, subject: 'Received' }], id: 'form-1' }),
  )
  return limitFormEmails(
    [createEmail(to)],
    Object.assign(mock<EmailArgs>(), { data: { form: 'form-1' }, req }),
  )
}

const sendTimes = async (count: number, emailTo: string, to: string) =>
  Array.from({ length: count }).reduce<Promise<number>>(
    async (previous) => (await previous) + (await send(emailTo, to)).length,
    Promise.resolve(0),
  )

describe('Form submissions', () => {
  it('are counted per caller', async () => {
    await Array.from({ length: 20 }).reduce<Promise<void>>(async (previous) => {
      await previous
      await submit('192.0.2.20')
    }, Promise.resolve())

    await expect(submit('192.0.2.20')).rejects.toMatchObject({ status: 429 })
    await expect(submit('192.0.2.21')).resolves.toBeUndefined()
  })

  it('send a few mails a day to an address from the form', async () => {
    expect(await sendTimes(7, '{{email}}', 'visitor@example.test')).toBe(5)
    expect(await sendTimes(1, '{{email}}', 'Visitor@Example.test')).toBe(0)
    expect(await sendTimes(1, '{{email}}', 'one@example.test, two@example.test')).toBe(0)
  })

  it('always send mails to an address that administrators set', async () => {
    expect(await sendTimes(7, 'owner@example.test', 'owner@example.test')).toBe(7)
  })

  it('of the contact form notify the site itself', () => {
    expect(contactForm.emails?.map((email) => email.emailTo)).toEqual([undefined])
  })
})
