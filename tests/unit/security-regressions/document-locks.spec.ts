import { afterAll, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { AccessArgs, PayloadRequest } from 'payload'
import type { Company, PayloadLockedDocument, User } from '@/payload-types'
import { saveDespiteLocks } from '@/security/documentLocks/utils'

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
// Loads the configuration only; nothing connects to MongoDB.
const config = await (await import('@/payload.config')).default
afterAll(() => vi.unstubAllEnvs())

const locks = config.collections.find((entry) => entry.slug === 'payload-locked-documents')
if (!locks) {
  throw new Error('Document locks are switched off.')
}

/** A lock held by `holder` on a company owned by `owner`. */
const requestBy = (id: string, role: 'admin' | 'user', holder: string, owner: string) => {
  const req = mockDeep<PayloadRequest>()
  req.user = mock<User & { collection: 'users' }>({ id, role: [role], collection: 'users' })
  req.payload.findByID.mockImplementation(async (options) =>
    options.collection === 'payload-locked-documents'
      ? mock<PayloadLockedDocument>({
          id: 'lock',
          document: { relationTo: 'companies', value: 'company' },
          user: { relationTo: 'users', value: holder },
        })
      : { ...mock<Company>(), createdBy: owner, id: 'company' },
  )
  return req
}

const takeOver = (id: string): AccessArgs['data'] => ({ user: { relationTo: 'users', value: id } })

describe('Document locks', () => {
  it.each([
    { by: 'the holder', id: 'holder', role: 'user' as const, allowed: true },
    { by: 'the owner of the record', id: 'owner', role: 'user' as const, allowed: true },
    { by: 'an administrator', id: 'admin', role: 'admin' as const, allowed: true },
    { by: 'anyone else', id: 'stranger', role: 'user' as const, allowed: false },
  ])('lets a lock be taken over or removed by $by: $allowed', async ({ allowed, id, role }) => {
    const req = requestBy(id, role, 'holder', 'owner')
    expect(await locks.access.update({ data: takeOver(id), id: 'lock', req })).toBe(allowed)
    expect(await locks.access.delete({ id: 'lock', req })).toBe(allowed)
    expect(await locks.access.create({ data: takeOver(id), req })).toBe(role === 'admin')
  })

  it("accepts nothing but the requester's own name on a lock", async () => {
    const req = requestBy('holder', 'user', 'holder', 'owner')
    const other = { data: takeOver('other'), id: 'lock', req }
    expect(await locks.access.update(other)).toBe(false)
    const dated = { ...takeOver('holder'), updatedAt: '2099-01-01T00:00:00.000Z' }
    expect(await locks.access.update({ data: dated, id: 'lock', req })).toBe(false)
  })

  it('lets everyone who works in the admin panel see that a record is being edited', async () => {
    const req = requestBy('stranger', 'user', 'holder', 'owner')
    expect(await locks.access.read({ req })).toBe(true)
  })

  it('never refuses a change because of a lock', async () => {
    const missing = config.collections
      .filter((collection) => !collection.slug.startsWith('payload-'))
      .filter((collection) => !collection.hooks.beforeOperation?.includes(saveDespiteLocks))
    expect(missing.map((collection) => collection.slug)).toEqual([])
    const run = (operation: 'delete' | 'read' | 'update') =>
      saveDespiteLocks(
        Object.assign(mockDeep<Parameters<typeof saveDespiteLocks>[0]>(), {
          args: { overrideLock: false },
          operation,
        }),
      )
    expect(await run('update')).toEqual({ overrideLock: true })
    expect(await run('delete')).toEqual({ overrideLock: true })
    expect(await run('read')).toEqual({ overrideLock: false })
  })
})
