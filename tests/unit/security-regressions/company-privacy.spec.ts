import { afterEach, describe, expect, it, vi } from 'vitest'
import { mock, mockDeep } from 'vitest-mock-extended'
import type { CollectionBeforeChangeHook } from 'payload'

import { Companies } from '@/collections/Companies'
import { keepCompanyPrivate } from '@/hooks/keepCompanyPrivate'
import type { User } from '@/payload-types'

type HookArgs = Parameters<CollectionBeforeChangeHook>[0]

const updateCompany = async (
  data: { isPrivate?: boolean; name?: string },
  original: { isPrivate: boolean },
  role?: 'admin' | 'user',
) => {
  const req = mockDeep<HookArgs['req']>()
  req.user = role
    ? mock<User & { collection: 'users' }>({ id: 'member', role: [role], collection: 'users' })
    : null

  return keepCompanyPrivate({
    collection: mock<HookArgs['collection']>({ slug: 'companies' }),
    context: {},
    data: { ...original, ...data },
    operation: 'update',
    originalDoc: { id: 'company-1', ...original },
    req,
  })
}

describe('Company privacy on servers where only administrators add content', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('runs for every company change', () => {
    expect(Companies.hooks?.beforeChange).toContain(keepCompanyPrivate)
  })

  it('lets members edit a private company but not make it public', async () => {
    vi.stubEnv('BLOCK_NON_ADMIN_CONTENT_CREATION', 'true')

    await expect(updateCompany({ name: 'New name' }, { isPrivate: true }, 'user')).resolves.toEqual(
      { name: 'New name', isPrivate: true },
    )
    await expect(updateCompany({ isPrivate: false }, { isPrivate: true }, 'user')).rejects.toThrow(
      'Only an administrator can make this company public',
    )
  })

  it('leaves administrators, server code and public companies alone', async () => {
    vi.stubEnv('BLOCK_NON_ADMIN_CONTENT_CREATION', 'true')
    const open = { isPrivate: false }

    await expect(updateCompany(open, { isPrivate: true }, 'admin')).resolves.toEqual(open)
    await expect(updateCompany(open, { isPrivate: true })).resolves.toEqual(open)
    await expect(updateCompany({ isPrivate: true }, open, 'user')).resolves.toEqual({
      isPrivate: true,
    })
  })

  it('lets members publish their company when everyone may add content', async () => {
    vi.stubEnv('BLOCK_NON_ADMIN_CONTENT_CREATION', 'false')

    await expect(updateCompany({ isPrivate: false }, { isPrivate: true }, 'user')).resolves.toEqual(
      { isPrivate: false },
    )
  })
})
