import { describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import { createLocalReq, type Payload, type PayloadRequest } from 'payload'
import { createDefaultCompany } from '@/hooks/createDefaultCompany'
import type { User } from '@/payload-types'

describe('Default company creation', () => {
  it.each([null, mock<User & { collection: 'users' }>({ id: 'operator', collection: 'users' })])(
    'creates the company as the new user and leaves the calling request identity unchanged',
    async (caller) => {
      const owners: Array<string | undefined> = []
      const payload = mockDeep<Payload>()
      Object.assign(payload, { config: { admin: { user: 'users' }, i18n: { fallbackLanguage: 'en' } } })
      // Payload's own request helper, as payload.create runs it before the collection's hooks.
      vi.mocked(payload.create).mockImplementation(async (options) => {
        const local = await createLocalReq({ req: options.req, user: options.user }, payload)
        owners.push(local.user?.id)
        return mock()
      })
      const req = await createLocalReq({ req: { i18n: mock<PayloadRequest['i18n']>(), user: caller } }, payload)
      const doc = { id: 'new-member', name: 'New member', identity: 'tribe' }
      const args = mock<Parameters<typeof createDefaultCompany>[0]>({ operation: 'create' })
      args.doc = doc
      args.req = req

      await createDefaultCompany(args)

      expect(owners).toEqual(['new-member'])
      expect(req.user?.id ?? null).toBe(caller?.id ?? null)
    },
  )
})
