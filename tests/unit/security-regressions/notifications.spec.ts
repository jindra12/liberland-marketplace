import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { CollectionAfterChangeHook, PayloadRequest, TypeWithVersion } from 'payload'
import { en } from 'payload/i18n/en'
import type { Company, Product } from '@/payload-types'
import { sendItemUpdateNotifications } from '@/hooks/sendItemUpdateNotifications'
import { sendOrderCompletedNotifications } from '@/hooks/sendOrderCompletedNotifications'
import { buildFrontendDocumentURL } from '@/utilities/notificationDiff'

const { getRecipients, buildEmail, sendEmails } = vi.hoisted(() => ({
  getRecipients: vi.fn(async (): Promise<{ email: string }[]> => []),
  buildEmail: vi.fn(async () => ({ html: '', text: '' })),
  sendEmails: vi.fn(),
}))
vi.mock('@/newsletter/notificationSubscriptions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/newsletter/notificationSubscriptions')>()),
  getNotificationRecipientsForTarget: getRecipients,
  buildNotificationSubscriptionUnsubscribeURL: vi.fn(),
}))
vi.mock('@/hooks/notificationEmails', () => ({
  buildNotificationEmail: buildEmail,
  sendNotificationEmails: sendEmails,
}))

describe('Publication and purchase notifications', () => {
  beforeEach(() => vi.clearAllMocks())

  it('does not look up subscribers or email draft-only company edits', async () => {
    const req = mockDeep<PayloadRequest>()
    req.payload.config.collections = []
    const previousDoc = { id: 'company', name: 'Public name', _status: 'published' as const }
    const doc = { id: 'company', name: 'Confidential draft', _status: 'draft' as const }
    await sendItemUpdateNotifications('companies')(
      Object.assign(mock<Parameters<CollectionAfterChangeHook<Company>>[0]>(), {
        req,
        operation: 'update',
        previousDoc,
        doc,
      }),
    )
    expect(getRecipients).not.toHaveBeenCalled()
  })

  it('recognises a draft save when the caller selected fields without the status', async () => {
    await sendItemUpdateNotifications('companies')(
      Object.assign(mock<Parameters<CollectionAfterChangeHook<Company>>[0]>(), {
        req: mockDeep<PayloadRequest>(),
        operation: 'update',
        previousDoc: { id: 'company', name: 'Public name', _status: 'published' as const },
        data: { name: 'Unfinished name', _status: 'draft' as const },
        doc: { id: 'company', name: 'Unfinished name' },
      }),
    )
    expect(getRecipients).not.toHaveBeenCalled()
  })

  it.each([
    { label: 'the published version before the draft', earlier: ['First public text'], mails: 1 },
    { label: 'nothing on the first publication', earlier: [], mails: 0 },
  ])('compares a publication with $label', async ({ earlier, mails }) => {
    getRecipients.mockResolvedValueOnce([{ email: 'follower@example.test' }])
    const company = (description: string) =>
      mock<Company>({ id: 'company', name: 'Company', description, _status: 'published' })
    const req = mockDeep<PayloadRequest>()
    Object.assign(req.payload.config, {
      collections: [
        {
          slug: 'companies',
          fields: [
            { name: 'name', type: 'text' },
            { name: 'description', type: 'textarea' },
          ],
        },
      ],
      i18n: { fallbackLanguage: 'en', supportedLanguages: { en }, translations: {} },
      localization: false,
    })
    req.payload.findByID.mockResolvedValue({ ...company('New public text') })
    req.payload.findVersions.mockResolvedValue(
      Object.assign(mock<Awaited<ReturnType<typeof req.payload.findVersions>>>(), {
        docs: ['New public text', ...earlier].map((text) =>
          Object.assign(mock<TypeWithVersion<Company>>(), { version: { ...company(text) } }),
        ),
      }),
    )
    await sendItemUpdateNotifications('companies')(
      Object.assign(mock<Parameters<CollectionAfterChangeHook<Company>>[0]>(), {
        req,
        operation: 'update',
        previousDoc: { ...company('Unfinished text'), _status: 'draft' as const },
        data: { ...company('New public text') },
        doc: { ...company('New public text') },
      }),
    )
    expect(req.payload.findByID).toHaveBeenCalledWith(
      expect.objectContaining({
        overrideAccess: false,
        req: expect.objectContaining({ user: null }),
      }),
    )
    const texts = req.payload.sendEmail.mock.calls.map(([mail]) => String(mail.text))
    expect(texts).toHaveLength(mails)
    texts.forEach((text) => {
      expect(text).toContain('Before: First public text')
      expect(text).toContain('After: New public text')
      expect(text).not.toContain('Unfinished')
    })
  })

  it('notification links contain the source-qualified canonical company path', () => {
    vi.stubEnv('NEXT_PUBLIC_FRONTEND_URL', 'https://frontend.example')
    vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://backend.example')
    expect(buildFrontendDocumentURL({ collection: 'companies', id: 'company' })).toBe(
      `https://frontend.example/companies/company/${Buffer.from('https://backend.example').toString('hex')}`,
    )
  })

  it('formats an order amount stored in cents as dollars in the notification', async () => {
    const req = mockDeep<PayloadRequest>()
    req.payload.db.findOne
      .mockResolvedValueOnce(mock<Product>({ company: 'company' }))
      .mockResolvedValueOnce(mock<Company>({ email: 'seller@example.test' }))
    await sendOrderCompletedNotifications(
      Object.assign(mock<Parameters<CollectionAfterChangeHook>[0]>(), {
        req,
        operation: 'update',
        previousDoc: { status: 'processing' },
        doc: {
          id: 'order',
          amount: 1234,
          status: 'completed',
          items: [{ product: 'product' }],
          customerEmail: 'buyer@example.test',
        },
      }),
    )
    expect(buildEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.arrayContaining([{ label: 'Amount', value: '12.34' }]),
      }),
    )
  })

  it('notifies the buyer as well as the seller when an order completes', async () => {
    const req = mockDeep<PayloadRequest>()
    req.payload.db.findOne
      .mockResolvedValueOnce(mock<Product>({ company: 'company' }))
      .mockResolvedValueOnce(mock<Company>({ email: 'seller@example.test' }))
    await sendOrderCompletedNotifications(
      Object.assign(mock<Parameters<CollectionAfterChangeHook>[0]>(), {
        req,
        operation: 'update',
        previousDoc: { status: 'processing' },
        doc: {
          id: 'order',
          amount: 1234,
          status: 'completed',
          items: [{ product: 'product' }],
          customerEmail: 'buyer@example.test',
        },
      }),
    )
    expect(sendEmails).toHaveBeenCalledWith(
      expect.objectContaining({
        recipients: expect.arrayContaining(['seller@example.test', 'buyer@example.test']),
      }),
    )
  })

  it('notifies the buyer and every seller it can reach', async () => {
    const companies: Record<string, () => Company | null> = {
      deleted: () => null,
      unreadable: () => {
        throw new Error('Company lookup failed')
      },
      reachable: () => mock<Company>({ email: 'seller@example.test' }),
    }
    const req = mockDeep<PayloadRequest>()
    // Each product belongs to the company of the same name.
    req.payload.db.findOne.mockImplementation(async ({ collection, where }) => {
      const id = String(where && 'id' in where && 'equals' in where.id ? where.id.equals : '')
      return collection === 'products' ? mock<Product>({ company: id }) : companies[id]()
    })
    await sendOrderCompletedNotifications(
      Object.assign(mock<Parameters<CollectionAfterChangeHook>[0]>(), {
        req,
        operation: 'update',
        previousDoc: { status: 'processing' },
        doc: {
          id: 'order',
          amount: 1234,
          status: 'completed',
          items: Object.keys(companies).map((product) => ({ product, quantity: 1 })),
          customerEmail: 'buyer@example.test',
        },
      }),
    )
    expect(sendEmails).toHaveBeenCalledWith(
      expect.objectContaining({ recipients: ['seller@example.test', 'buyer@example.test'] }),
    )
  })
})
