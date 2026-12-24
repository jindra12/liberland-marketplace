import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mock } from 'vitest-mock-extended'
import { duplicateOperation, type PayloadRequest } from 'payload'

import type { User } from '@/payload-types'

vi.mock('@payloadcms/email-nodemailer', () => ({
  nodemailerAdapter: async () => () => ({
    name: 'unit-test-email',
    defaultFromAddress: 'unit@example.test',
    defaultFromName: 'Unit tests',
    sendEmail: vi.fn(),
  }),
}))

vi.stubEnv('BETTER_AUTH_SECRET', 'unit-test-secret-not-a-production-credential')
vi.stubEnv('PAYLOAD_SECRET', 'unit-test-payload-secret')
vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://backend.example')
vi.stubEnv('NEXT_PUBLIC_FRONTEND_URL', 'https://frontend.example')
// Loads the configured collections only: nothing connects to MongoDB.
const config = await (await import('@/payload.config')).default
afterAll(() => vi.unstubAllEnvs())

const create = vi.fn()

/** Run Payload's own duplicate operation on the configured fields that the stored document has. */
const copyAsSomebodyElse = async (slug: 'companies' | 'products', stored: object) => {
  const configured = config.collections.find((entry) => entry.slug === slug)
  if (!configured) {
    throw new Error(`Missing configured ${slug} collection`)
  }
  const names = [...Object.keys(stored), 'createdBy']
  const collection = {
    ...configured,
    access: { ...configured.access, create: () => true, read: () => true },
    fields: configured.flattenedFields.filter((field) => names.includes(field.name)),
    hooks: { ...configured.hooks, afterChange: [], afterOperation: [], afterRead: [] },
    versions: undefined,
  }
  const user = mock<User & { collection: 'users' }>({
    id: 'somebody-else',
    role: ['user'],
    emailVerified: true,
    collection: 'users',
  })
  const req = Object.assign(mock<PayloadRequest>(), {
    context: {},
    fallbackLocale: null,
    file: undefined,
    headers: new Headers(),
    locale: null,
    payload: {
      blocks: {},
      collections: { [slug]: { config: collection }, users: { config: {} } },
      config,
      db: {
        create,
        defaultIDType: 'text',
        findOne: async () => structuredClone({ id: 'original', createdBy: 'owner', ...stored }),
      },
      logger: { error: vi.fn() },
    },
    query: {},
    transactionID: undefined,
    user,
  })
  const copy = await duplicateOperation(
    Object.assign(mock<Parameters<typeof duplicateOperation>[0]>(), {
      id: 'original',
      autosave: false,
      collection: { config: collection },
      data: {},
      depth: 0,
      disableVerificationEmail: true,
      draft: false,
      duplicateFromID: undefined,
      overrideAccess: false,
      populate: undefined,
      publishAllLocales: undefined,
      publishSpecificLocale: undefined,
      req,
      select: undefined,
      selectedLocales: undefined,
      showHiddenFields: false,
    }),
  )
  return { copy, saved: create.mock.calls[0]?.[0].data }
}

describe('Copies of a document', () => {
  beforeEach(() => {
    create.mockReset()
    create.mockImplementation(async ({ data }) => ({ id: 'copy', ...data }))
  })

  it('keeps the payment integration of a company out of its copy', async () => {
    const { copy, saved } = await copyAsSomebodyElse('companies', {
      name: 'Company',
      ownershipTransfer: { newOwnerID: 'recipient' },
      paymentWebhookSecret: 'stored',
      paymentWebhookUrl: 'https://seller.example/webhook',
    })
    expect(copy).toMatchObject({ name: 'Company', createdBy: 'somebody-else' })
    expect(saved.name).toBe('Company')
    expect(saved.ownershipTransfer).toBeUndefined()
    expect(saved.paymentWebhookSecret).toBeUndefined()
    expect(saved.paymentWebhookUrl).toBeUndefined()
  })

  it('keeps the synced calendars of a rent out of its copy', async () => {
    const { copy, saved } = await copyAsSomebodyElse('products', {
      name: 'Cabin',
      availability: [{ id: 'window', from: '2027-01-02T12:00:00.000Z', until: null }],
      blockedNights: [
        { from: '2027-01-02T12:00:00.000Z', until: '2027-01-14T12:00:00.000Z', importId: 'airbnb' },
      ],
      calendarImports: [{ id: 'airbnb', label: 'Airbnb', url: 'https://calendar.example/a.ics' }],
      listingType: 'rent',
      location: 'Cabin',
    })
    expect(copy).toMatchObject({ name: 'Cabin', listingType: 'rent' })
    expect(saved.availability).toHaveLength(1)
    expect(saved.calendarImports ?? []).toHaveLength(0)
    expect(saved.blockedNights ?? []).toHaveLength(0)
  })
})
