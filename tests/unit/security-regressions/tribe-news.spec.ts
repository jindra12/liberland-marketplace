import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { CollectionAfterChangeHook, PayloadRequest } from 'payload'

import { sendRelatedItemPublishedNotifications } from '@/hooks/sendRelatedItemPublishedNotifications'
import {
  TRIBE_NEWS_MAILS_PER_AUTHOR,
  TRIBE_NEWS_MAILS_PER_TRIBE,
  TRIBE_NEWS_WINDOW_SECONDS,
} from '@/newsletter/constants'
import type { Company, Identity, User } from '@/payload-types'

vi.mock('@/newsletter/notificationSubscriptions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/newsletter/notificationSubscriptions')>()),
  getNotificationRecipientsForTarget: async () => [
    { email: 'first@example.test' },
    { email: 'second@example.test' },
  ],
}))

const FOLLOWERS = 2
const announce = sendRelatedItemPublishedNotifications<Company>({
  childCollection: 'companies',
  getParentID: (doc) => (typeof doc.identity === 'string' ? doc.identity : doc.identity.id),
  parentCollection: 'identities',
})

const createRequest = () => {
  const req = mockDeep<PayloadRequest>()
  req.payload.db.updateOne.mockResolvedValue(mock<Document>())
  req.payload.findByID.mockResolvedValue({
    ...mock<Identity>({ name: 'Makers', serverURL: 'https://backend.example' }),
  })
  return req
}

const publish = (
  req: PayloadRequest,
  tribe: string,
  author: { id: string; bot?: boolean; role?: User['role'] },
) => {
  req.user = mock<User & { collection: 'users' }>({
    bot: false,
    role: ['user'],
    ...author,
    collection: 'users',
  })
  return announce(
    Object.assign(mock<Parameters<CollectionAfterChangeHook<Company>>[0]>(), {
      req,
      operation: 'create' as const,
      doc: mock<Company>({
        id: 'company',
        name: 'New company',
        identity: tribe,
        _status: 'published',
      }),
    }),
  )
}

const inOrder = async (times: number, run: (index: number) => Promise<object>) =>
  Array.from({ length: times }).reduce<Promise<object>>(async (previous, _, index) => {
    await previous
    return run(index)
  }, Promise.resolve({}))

describe('News about companies in a tribe', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date('2026-03-01T10:00:00.000Z'),
      toFake: ['Date', 'clearTimeout', 'setTimeout'],
    })
    vi.stubEnv('NEXT_PUBLIC_FRONTEND_URL', 'https://frontend.example')
    vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://backend.example')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('mails the first companies of one author and announces the others together', async () => {
    const req = createRequest()
    await inOrder(TRIBE_NEWS_MAILS_PER_AUTHOR + 5, () => publish(req, 'tribe-a', { id: 'author' }))
    expect(req.payload.sendEmail).toHaveBeenCalledTimes(TRIBE_NEWS_MAILS_PER_AUTHOR * FOLLOWERS)
    const summaries = req.payload.jobs.queue.mock.calls.map(([job]) => job)
    expect(summaries).toHaveLength(FOLLOWERS)
    expect(summaries[0]).toMatchObject({
      task: 'sendNotificationEmail',
      input: {
        subject: 'More new companies in Makers',
        text: expect.stringMatching(/frontend\.example\/tribes\/tribe-a[^]*Unsubscribe: https/),
        to: 'first@example.test',
      },
      waitUntil: new Date(Date.now() + TRIBE_NEWS_WINDOW_SECONDS * 1000),
    })
    await publish(req, 'tribe-a', { id: 'other-author' })
    expect(req.payload.sendEmail).toHaveBeenCalledTimes(
      (TRIBE_NEWS_MAILS_PER_AUTHOR + 1) * FOLLOWERS,
    )
  })

  it('caps the single mails followers of one tribe get from many authors', async () => {
    const req = createRequest()
    await inOrder(TRIBE_NEWS_MAILS_PER_TRIBE + 5, (index) =>
      publish(req, 'tribe-b', { id: `author-${index}` }),
    )
    expect(req.payload.sendEmail).toHaveBeenCalledTimes(TRIBE_NEWS_MAILS_PER_TRIBE * FOLLOWERS)
    expect(req.payload.jobs.queue).toHaveBeenCalledTimes(FOLLOWERS)
  })

  it.each([
    { label: 'an admin', author: { id: 'admin', role: ['admin'] as User['role'] } },
    { label: 'the news bot', author: { id: 'bot', bot: true } },
  ])('mails every company published by $label at once', async ({ author }) => {
    const req = createRequest()
    const companies = TRIBE_NEWS_MAILS_PER_TRIBE + 5
    await inOrder(companies, () => publish(req, 'tribe-c', author))
    expect(req.payload.sendEmail).toHaveBeenCalledTimes(companies * FOLLOWERS)
    expect(req.payload.jobs.queue).not.toHaveBeenCalled()
  })
})
