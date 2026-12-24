import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type {
  CollectionAfterChangeHook,
  CollectionBeforeChangeHook,
  CollectionConfig,
  PayloadRequest,
} from 'payload'

import { InformationRequests } from '@/collections/InformationRequests'
import { Reports } from '@/collections/Reports'
import { sendInformationRequestCreatedNotifications } from '@/hooks/sendInformationRequestCreatedNotifications'
import { sendReportCreatedNotifications } from '@/hooks/sendReportCreatedNotifications'
import {
  INFORMATION_REQUEST_QUOTA,
  MODERATION_MAIL_WINDOW_SECONDS,
  MODERATION_MAILS_PER_WINDOW,
  REPORT_QUOTA,
} from '@/moderation/constants'
import type { User } from '@/payload-types'

vi.mock('@/hooks/adminNotificationEmails', () => ({
  getAdminNotificationEmails: async () => ['first@example.test', 'second@example.test'],
}))

const requestAs = (id: string, role: 'admin' | 'user' = 'user') => {
  const req = mockDeep<PayloadRequest>()
  req.user = mock<User & { collection: 'users' }>({ id, role: [role], collection: 'users' })
  return req
}

const create = (collection: CollectionConfig, req: PayloadRequest) =>
  (collection.hooks?.beforeChange ?? []).reduce(
    async (previous: Promise<object>, hook) =>
      hook(
        Object.assign(mock<Parameters<CollectionBeforeChangeHook>[0]>(), {
          operation: 'create' as const,
          data: await previous,
          req,
        }),
      ),
    Promise.resolve({}),
  )

const inOrder = async (times: number, run: (index: number) => Promise<object>) =>
  Array.from({ length: times }).reduce<Promise<object>>(async (previous, _, index) => {
    await previous
    return run(index)
  }, Promise.resolve({}))

describe('Moderation records', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date('2026-03-01T10:00:00.000Z'),
      toFake: ['Date', 'clearTimeout', 'setTimeout'],
    })
    vi.stubEnv('NEXT_PUBLIC_SERVER_URL', 'https://backend.example')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it.each([
    { collection: Reports, quota: REPORT_QUOTA },
    { collection: InformationRequests, quota: INFORMATION_REQUEST_QUOTA },
  ])(
    'limits $collection.slug from one account and leaves other accounts and admins alone',
    async ({ collection, quota }) => {
      const author = requestAs('author')
      await inOrder(quota.points, () => create(collection, author))
      await expect(create(collection, author)).rejects.toMatchObject({
        status: 429,
        data: { retryAfter: quota.durationSeconds },
      })
      await expect(create(collection, requestAs('someone-else'))).resolves.toBeDefined()
      const admin = requestAs('admin', 'admin')
      await inOrder(quota.points + 1, () => create(collection, admin))
    },
  )

  it.each([
    { slug: 'reports', notify: sendReportCreatedNotifications },
    { slug: 'information-requests', notify: sendInformationRequestCreatedNotifications },
  ])(
    'mails the first $slug one by one and announces the rest of the hour in one follow-up',
    async ({ slug, notify }) => {
      const req = mockDeep<PayloadRequest>()
      const store = (index: number) =>
        notify(
          Object.assign(mock<Parameters<CollectionAfterChangeHook>[0]>(), {
            operation: 'create' as const,
            doc: {
              id: `record-${index}`,
              contentLink: `https://example.test/${index}`,
              reason: 'Fixture',
              user: 'author',
            },
            req,
          }),
        )
      await inOrder(MODERATION_MAILS_PER_WINDOW + 15, store)
      expect(req.payload.sendEmail).toHaveBeenCalledTimes(MODERATION_MAILS_PER_WINDOW * 2)
      const followUps = req.payload.jobs.queue.mock.calls.map(([job]) => job)
      expect(followUps).toHaveLength(2)
      expect(followUps[0]).toMatchObject({
        task: 'sendNotificationEmail',
        input: {
          to: 'first@example.test',
          text: expect.stringContaining(`https://backend.example/admin/collections/${slug}`),
        },
        waitUntil: new Date(Date.now() + MODERATION_MAIL_WINDOW_SECONDS * 1000),
      })

      await vi.advanceTimersByTimeAsync(MODERATION_MAIL_WINDOW_SECONDS * 1000 + 1)
      await store(100)
      expect(req.payload.sendEmail).toHaveBeenCalledTimes(MODERATION_MAILS_PER_WINDOW * 2 + 2)
    },
  )
})
